const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/subscribe') {
      return handleSubscribe(request, env);
    }

    if (request.method === 'POST' && url.pathname === '/unsubscribe') {
      return handleUnsubscribe(request, env);
    }

    if (request.method === 'POST' && url.pathname === '/notify') {
      return handleNotify(request, env);
    }

    if (url.pathname === '/subscriptions') {
      return handleListSubscriptions(env);
    }

    return json({ error: 'Not found' }, 404);
  },
};

async function handleSubscribe(request, env) {
  const { team, subscription } = await request.json();
  if (!team || !subscription) {
    return json({ error: 'Missing team or subscription' }, 400);
  }
  const key = `sub:${subscription.endpoint}`;
  await env.PUSH_SUBS.put(key, JSON.stringify({ team, subscription, created: new Date().toISOString() }));
  return json({ ok: true, team });
}

async function handleUnsubscribe(request, env) {
  const { endpoint } = await request.json();
  if (!endpoint) return json({ error: 'Missing endpoint' }, 400);
  await env.PUSH_SUBS.delete(`sub:${endpoint}`);
  return json({ ok: true });
}

async function handleListSubscriptions(env) {
  const list = await env.PUSH_SUBS.list({ prefix: 'sub:' });
  const subs = [];
  for (const key of list.keys) {
    const val = await env.PUSH_SUBS.get(key.name, 'json');
    if (val) subs.push({ team: val.team, endpoint: val.subscription.endpoint });
  }
  return json({ subscriptions: subs });
}

async function handleNotify(request, env) {
  const { homeTeam, awayTeam, scorer, scorerTeam, homeScore, awayScore, tablePosition } = await request.json();
  if (!homeTeam || !awayTeam || !scorer) {
    return json({ error: 'Missing required fields' }, 400);
  }

  const list = await env.PUSH_SUBS.list({ prefix: 'sub:' });
  const sent = [];
  const failed = [];

  for (const key of list.keys) {
    const val = await env.PUSH_SUBS.get(key.name, 'json');
    if (!val) continue;
    if (val.team !== homeTeam && val.team !== awayTeam) continue;

    const isMyTeam = val.team === scorerTeam;
    const myScore = val.team === homeTeam ? homeScore : awayScore;
    const theirScore = val.team === homeTeam ? awayScore : homeScore;
    const status = myScore > theirScore ? 'winning' : myScore < theirScore ? 'losing' : 'drawing';

    let body = `${scorerTeam}: GOAL — ${scorer} has scored ${isMyTeam ? 'for you' : 'against you'}. `;
    body += `You're ${status} ${myScore}-${theirScore}`;
    if (tablePosition) body += ` and have moved into ${tablePosition} in the table`;

    const payload = JSON.stringify({
      title: 'RFF 26/27',
      body,
      tag: `goal-${Date.now()}`,
    });

    try {
      const resp = await sendPush(val.subscription, payload, env);
      if (resp.ok) {
        sent.push(val.team);
      } else if (resp.status === 410) {
        await env.PUSH_SUBS.delete(key.name);
        failed.push({ team: val.team, reason: 'expired' });
      } else {
        failed.push({ team: val.team, reason: `HTTP ${resp.status}` });
      }
    } catch (e) {
      failed.push({ team: val.team, reason: e.message });
    }
  }

  return json({ sent: sent.length, failed: failed.length, details: { sent, failed } });
}

async function sendPush(subscription, payload, env) {
  const vapidHeaders = await getVapidHeaders(subscription.endpoint, env);
  return fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      ...vapidHeaders,
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      'TTL': '86400',
    },
    body: await encryptPayload(subscription, payload),
  });
}

async function getVapidHeaders(endpoint, env) {
  const audience = new URL(endpoint).origin;
  const expiry = Math.floor(Date.now() / 1000) + 12 * 3600;

  const header = { typ: 'JWT', alg: 'ES256' };
  const claims = {
    aud: audience,
    exp: expiry,
    sub: 'mailto:rff-notifications@example.com',
  };

  const headerB64 = base64url(JSON.stringify(header));
  const claimsB64 = base64url(JSON.stringify(claims));
  const unsigned = `${headerB64}.${claimsB64}`;

  const privateKeyRaw = base64urlDecode(env.VAPID_PRIVATE_KEY);
  const key = await crypto.subtle.importKey(
    'pkcs8',
    convertRawToP256Pkcs8(privateKeyRaw),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(unsigned)
  );

  const token = `${unsigned}.${base64url(new Uint8Array(derToRaw(signature)))}`;

  return {
    Authorization: `vapid t=${token}, k=${env.VAPID_PUBLIC_KEY}`,
  };
}

async function encryptPayload(subscription, payload) {
  const payloadBytes = new TextEncoder().encode(payload);
  const p256dh = base64urlDecode(subscription.keys.p256dh);
  const auth = base64urlDecode(subscription.keys.auth);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const localKeyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const localPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', localKeyPair.publicKey));

  const clientPubKey = await crypto.subtle.importKey('raw', p256dh, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: clientPubKey }, localKeyPair.privateKey, 256));

  const authInfo = concatBytes(new TextEncoder().encode('WebPush: info\0'), p256dh, localPubRaw);
  const prkCombine = await hmacSha256(auth, sharedSecret);
  const ikm = await hmacSha256(prkCombine, concatBytes(authInfo, new Uint8Array([1])));

  const cekInfo = new TextEncoder().encode('Content-Encoding: aes128gcm\0');
  const nonceInfo = new TextEncoder().encode('Content-Encoding: nonce\0');
  const prk = await hmacSha256(salt, ikm);
  const cek = (await hmacSha256(prk, concatBytes(cekInfo, new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmacSha256(prk, concatBytes(nonceInfo, new Uint8Array([1])))).slice(0, 12);

  const paddedPayload = concatBytes(payloadBytes, new Uint8Array([2]));
  const encKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, encKey, paddedPayload));

  const header = new Uint8Array(21 + localPubRaw.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096 + paddedPayload.length + 16);
  header[20] = localPubRaw.length;
  header.set(localPubRaw, 21);

  return concatBytes(header, encrypted);
}

function concatBytes(...arrays) {
  const len = arrays.reduce((s, a) => s + a.length, 0);
  const result = new Uint8Array(len);
  let offset = 0;
  for (const a of arrays) { result.set(a, offset); offset += a.length; }
  return result;
}

async function hmacSha256(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

function base64url(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let str = '';
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const binary = atob(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function convertRawToP256Pkcs8(rawKey) {
  const prefix = new Uint8Array([
    0x30, 0x41, 0x02, 0x01, 0x00, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48,
    0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03,
    0x01, 0x07, 0x04, 0x27, 0x30, 0x25, 0x02, 0x01, 0x01, 0x04, 0x20,
  ]);
  return concatBytes(prefix, rawKey);
}

function derToRaw(derSig) {
  const der = new Uint8Array(derSig);
  let offset = 2;
  const rLen = der[offset + 1];
  let r = der.slice(offset + 2, offset + 2 + rLen);
  offset = offset + 2 + rLen;
  const sLen = der[offset + 1];
  let s = der.slice(offset + 2, offset + 2 + sLen);
  if (r.length > 32) r = r.slice(r.length - 32);
  if (s.length > 32) s = s.slice(s.length - 32);
  const raw = new Uint8Array(64);
  raw.set(r, 32 - r.length);
  raw.set(s, 64 - s.length);
  return raw;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}
