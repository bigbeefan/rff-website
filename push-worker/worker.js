const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const BSD_BASE = 'https://sports.bzzoiro.com/api/v2';
const SHEET_ID = '1bVZCJROYXizZ2KNMu8QSSzBMef2NlxYkwlKRmkixEaM';

const FLASHSCORE_CLUBS = new Set([
  'Airdrie', 'Clyde', 'Cove Rangers', 'Dumbarton', 'Dunfermline', 'East Kilbride',
  'Edinburgh City', 'Falkirk', 'Forfar Athletic', 'Greenock Morton', 'Hamilton',
  'Kidderminster', 'Montrose', 'Partick Thistle', 'QOTS', 'Spartans', 'Stranraer',
  'Wealdstone', 'Worthing', 'Yeovil',
]);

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
    if (request.method === 'POST' && url.pathname === '/update-squads') {
      return handleUpdateSquads(request, env);
    }
    if (url.pathname === '/scorer-status') {
      return handleScorerStatus(env);
    }
    if (request.method === 'POST' && url.pathname === '/scorer-toggle') {
      return handleScorerToggle(request, env);
    }
    if (url.pathname === '/scorer-test') {
      return handleScorerTest(env);
    }
    if (url.pathname === '/live-scores') {
      return handleLiveScores(env);
    }
    if (url.pathname === '/debug-scorer') {
      return handleDebugScorer(env);
    }
    if (request.method === 'POST' && url.pathname === '/set-kickoff') {
      return handleSetKickoff(request, env);
    }
    if (url.pathname === '/kickoff-status') {
      return handleKickoffStatus(env);
    }
    if (request.method === 'POST' && url.pathname === '/manual-goal') {
      return handleManualGoal(request, env);
    }
    if (request.method === 'POST' && url.pathname === '/fix-state') {
      return handleFixState(request, env);
    }

    return json({ error: 'Not found' }, 404);
  },

  async scheduled(event, env, ctx) {
    const now = new Date();
    const ukStr = now.toLocaleString('en-US', { timeZone: 'Europe/London', hour12: false });
    const uk = new Date(ukStr);
    const day = uk.getDay();
    const hours = uk.getHours();
    const minutes = uk.getMinutes();

    if (day === 2 && hours === 9 && minutes < 5) {
      ctx.waitUntil(sendGwSummary(env));
      return;
    }
    if (day === 2 && hours === 17 && minutes >= 28 && minutes <= 32) {
      ctx.waitUntil(sendTransferReminder(env));
      return;
    }

    ctx.waitUntil(checkKickoffNotification(now, env));
    ctx.waitUntil(runLiveScorer(env));
  },
};

// ─── Subscription handlers ───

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
    if (val) subs.push({ team: val.team, subscription: val.subscription });
  }
  return json({ subscriptions: subs });
}

// ─── Notify handler (manual notifications) ───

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

    const payload = JSON.stringify({ title: 'RFF 26/27', body, tag: `goal-${Date.now()}` });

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

// ─── Scorer test (manual trigger) ───

async function handleScorerTest(env) {
  try {
    const config = await env.PUSH_SUBS.get('config:scorer_enabled', 'json');
    const squadsData = await env.PUSH_SUBS.get('config:squads', 'json');

    const checks = {
      enabled: config ? config.enabled : false,
      squadsLoaded: !!squadsData,
      bsdTokenSet: !!env.BSD_TOKEN,
      bsdTokenLength: env.BSD_TOKEN ? env.BSD_TOKEN.length : 0,
    };

    // Try a BSD API call
    try {
      const resp = await fetch(`${BSD_BASE}/events/live/`, {
        headers: { 'Authorization': `Token ${env.BSD_TOKEN}` },
      });
      const data = await resp.json();
      checks.bsdApiStatus = resp.status;
      checks.liveEvents = data.count || 0;
    } catch (e) {
      checks.bsdApiError = e.message;
    }

    // Run the actual scorer (without notifications for safety)
    if (checks.enabled && checks.squadsLoaded && checks.bsdTokenSet) {
      await runLiveScorer(env);
      const state = await env.PUSH_SUBS.get('scorer:state', 'json');
      checks.scorerRan = true;
      checks.lastCheck = state ? state.lastCheck : null;
      checks.goalsDetected = state ? state.goalsDetected.length : 0;
    }

    return json(checks);
  } catch (e) {
    return json({ error: e.message, stack: e.stack }, 500);
  }
}

// ─── Squads management ───

async function handleUpdateSquads(request, env) {
  const squads = await request.json();
  if (!squads || !squads.teams) {
    return json({ error: 'Invalid squads data' }, 400);
  }
  await env.PUSH_SUBS.put('config:squads', JSON.stringify(squads));
  return json({ ok: true, teams: Object.keys(squads.teams).length });
}

// ─── Scorer toggle (enable/disable cron) ───

async function handleScorerToggle(request, env) {
  const { enabled } = await request.json();
  await env.PUSH_SUBS.put('config:scorer_enabled', JSON.stringify({ enabled, updatedAt: new Date().toISOString() }));
  return json({ ok: true, enabled });
}

async function handleScorerStatus(env) {
  const config = await env.PUSH_SUBS.get('config:scorer_enabled', 'json');
  const state = await env.PUSH_SUBS.get('scorer:state', 'json');
  const squads = await env.PUSH_SUBS.get('config:squads', 'json');
  return json({
    enabled: config ? config.enabled : false,
    lastCheck: state ? state.lastCheck : null,
    goalsDetected: state ? state.goalsDetected.length : 0,
    squadsLoaded: !!squads,
    teamsTracked: squads ? Object.keys(squads.teams).length : 0,
  });
}

async function handleManualGoal(request, env) {
  const { player, rffTeam, club, minute, homeTeam, awayTeam, homeScore, awayScore } = await request.json();
  if (!player || !rffTeam) return json({ error: 'Missing player or rffTeam' }, 400);

  const squadsData = await env.PUSH_SUBS.get('config:squads', 'json');
  const teams = squadsData?.teams || {};
  const team = teams[rffTeam];
  if (!team) return json({ error: `Team ${rffTeam} not found` }, 400);

  const isLeague = (team.league || []).some(p => p.name.toLowerCase() === player.toLowerCase());

  const state = (await env.PUSH_SUBS.get('scorer:state', 'json')) || { goalsDetected: [] };
  const goalKey = `manual_${player.replace(/\s+/g, '_')}_${minute || 0}_${Date.now()}`;

  const goalInfo = {
    key: goalKey,
    player,
    rffTeam,
    club: club || 'Unknown',
    minute: minute || 0,
    goalType: 'regular',
    isLeague,
    homeTeam: homeTeam || 'Unknown',
    awayTeam: awayTeam || 'Unknown',
    homeScore: homeScore || 0,
    awayScore: awayScore || 0,
    eventId: 'manual',
    detectedAt: new Date().toISOString(),
  };

  state.goalsDetected.push(goalInfo);
  state.lastCheck = new Date().toISOString();
  await env.PUSH_SUBS.put('scorer:state', JSON.stringify(state));

  await sendGoalNotifications(goalInfo, env);

  return json({ ok: true, goal: goalInfo });
}

async function handleFixState(request, env) {
  const { removeKeys, updateGoals, suppressKeys } = await request.json();
  const state = (await env.PUSH_SUBS.get('scorer:state', 'json')) || { goalsDetected: [] };
  if (!state.suppressedKeys) state.suppressedKeys = [];
  const before = state.goalsDetected.length;

  if (removeKeys && removeKeys.length) {
    const removeSet = new Set(removeKeys);
    state.goalsDetected = state.goalsDetected.filter(g => !removeSet.has(g.key));
  }

  if (suppressKeys && suppressKeys.length) {
    const existing = new Set(state.suppressedKeys);
    for (const k of suppressKeys) { if (!existing.has(k)) state.suppressedKeys.push(k); }
  }

  if (updateGoals && updateGoals.length) {
    for (const upd of updateGoals) {
      const goal = state.goalsDetected.find(g => g.key === upd.key);
      if (goal) Object.assign(goal, upd.changes);
    }
  }

  state.lastCheck = new Date().toISOString();
  await env.PUSH_SUBS.put('scorer:state', JSON.stringify(state));
  return json({ ok: true, before, after: state.goalsDetected.length, goals: state.goalsDetected });
}

// ─── Kickoff notification ───

async function handleSetKickoff(request, env) {
  const { gameweek, kickoff } = await request.json();
  if (!gameweek || !kickoff) return json({ error: 'Missing gameweek or kickoff ISO time' }, 400);
  const kickoffDate = new Date(kickoff);
  if (isNaN(kickoffDate.getTime())) return json({ error: 'Invalid kickoff date' }, 400);
  const notifyAt = new Date(kickoffDate.getTime() - 60 * 60 * 1000);
  await env.PUSH_SUBS.put('config:gw_kickoff', JSON.stringify({
    gameweek, kickoff, notifyAt: notifyAt.toISOString(), sent: false,
  }));
  return json({ ok: true, gameweek, kickoff, notifyAt: notifyAt.toISOString() });
}

async function handleKickoffStatus(env) {
  const data = await env.PUSH_SUBS.get('config:gw_kickoff', 'json');
  return json(data || { configured: false });
}

async function checkKickoffNotification(now, env) {
  const data = await env.PUSH_SUBS.get('config:gw_kickoff', 'json');
  if (!data || data.sent) return;
  const notifyAt = new Date(data.notifyAt);
  const diff = now.getTime() - notifyAt.getTime();
  if (diff < 0 || diff > 5 * 60 * 1000) return;

  const list = await env.PUSH_SUBS.list({ prefix: 'sub:' });
  let sent = 0;
  for (const key of list.keys) {
    const val = await env.PUSH_SUBS.get(key.name, 'json');
    if (!val || !val.subscription) continue;
    try {
      const resp = await sendPush(val.subscription, JSON.stringify({
        title: '\u26BD Gameweek ' + data.gameweek + ' Kickoff',
        body: 'Gameweek ' + data.gameweek + ' begins in one hour!',
        tag: 'gw' + data.gameweek + '-kickoff',
        url: 'https://bigbeefan.github.io/rff-website/#fixtures',
      }), env);
      if (resp.status === 201 || resp.status === 200) sent++;
      if (resp.status === 410 || resp.status === 404) await env.PUSH_SUBS.delete(key.name);
    } catch (e) { /* skip */ }
  }
  data.sent = true;
  data.sentAt = now.toISOString();
  data.sentCount = sent;
  await env.PUSH_SUBS.put('config:gw_kickoff', JSON.stringify(data));
}

// ─── Debug scorer ───

async function handleDebugScorer(env) {
  const debug = {};
  try {
    const resp1 = await bsdFetch('/events/live/', env);
    const liveEvents = resp1.results || [];
    debug.liveEventCount = liveEvents.length;
    debug.liveStatuses = liveEvents.map(e => ({ team: e.home_team, status: e.status }));

    const today = new Date().toISOString().split('T')[0];
    const resp2 = await bsdFetch(`/events/?date_from=${today}&date_to=${today}&limit=200`, env);
    const todayEvents = resp2.results || [];
    debug.todayEventCount = todayEvents.length;
    const statusCounts = {};
    for (const e of todayEvents) { statusCounts[e.status] = (statusCounts[e.status] || 0) + 1; }
    debug.todayStatuses = statusCounts;
    const villaMatch = todayEvents.find(e => e.home_team === 'Aston Villa' || e.away_team === 'Aston Villa');
    if (villaMatch) debug.villaMatch = { id: villaMatch.id, home: villaMatch.home_team, away: villaMatch.away_team, status: villaMatch.status, score: `${villaMatch.home_score}-${villaMatch.away_score}` };

    const squadsData = await env.PUSH_SUBS.get('config:squads', 'json');
    if (!squadsData) { debug.error = 'no squads'; return json(debug); }
    const rffPlayers = buildPlayerIndex(squadsData);
    debug.playerCount = Object.keys(rffPlayers).length;

    const clubToPlayers = {};
    for (const p of Object.values(rffPlayers)) {
      if (p.source === 'flashscore') continue;
      const club = p.club.toLowerCase();
      if (!clubToPlayers[club]) clubToPlayers[club] = [];
      clubToPlayers[club].push(p);
    }
    debug.bsdClubs = Object.keys(clubToPlayers);

    const seenIds = new Set();
    const allEvents = [...liveEvents, ...todayEvents].filter(e => {
      if (seenIds.has(e.id)) return false;
      seenIds.add(e.id);
      return true;
    });

    const SKIP = new Set(['notstarted', 'not_started', 'cancelled', 'postponed', 'suspended', 'deleted']);
    const relevantEvents = allEvents.filter(e => {
      const home = e.home_team.toLowerCase();
      const away = e.away_team.toLowerCase();
      return !SKIP.has(e.status) && (clubToPlayers[home] || clubToPlayers[away]);
    });
    debug.relevantEventCount = relevantEvents.length;
    debug.relevantEvents = relevantEvents.map(e => ({
      id: e.id, home: e.home_team, away: e.away_team, status: e.status,
      score: `${e.home_score}-${e.away_score}`,
    }));

    for (const event of relevantEvents.slice(0, 3)) {
      try {
        const incidents = await bsdFetch(`/events/${event.id}/incidents/`, env);
        const goals = (incidents.incidents || []).filter(i => i.type === 'goal');
        debug['goals_' + event.id] = goals.map(g => {
          const matched = matchPlayerName(g.player, rffPlayers);
          return {
            player: g.player, minute: g.minute,
            matched: matched ? { name: matched.name, rffTeam: matched.rffTeam, source: matched.source } : null,
          };
        });
      } catch (e) { debug['error_' + event.id] = e.message; }
    }
  } catch (e) { debug.error = e.message; }
  return json(debug);
}

// ─── Live Scores endpoint (polled by app) ───

async function handleLiveScores(env) {
  const liveData = await env.PUSH_SUBS.get('live:scores', 'json');
  if (!liveData) return json({ active: false, lastCheck: null, matches: {}, goals: [] });
  return json(liveData);
}

// ─── Live Scorer (cron triggered) ───

async function runLiveScorer(env) {
  // Check BSD API for matches BEFORE touching KV — saves KV reads on quiet days
  let liveEvents = [];
  try {
    const resp = await bsdFetch('/events/live/', env);
    liveEvents = resp.results || [];
  } catch (e) { /* continue */ }

  const now = new Date();
  const today = now.toISOString().split('T')[0];
  const tomorrow = new Date(now.getTime() + 86400000).toISOString().split('T')[0];
  let todayEvents = [];
  try {
    const resp = await bsdFetch(`/events/?date_from=${today}&date_to=${today}&limit=200`, env);
    todayEvents = resp.results || [];
  } catch (e) { /* continue */ }
  let tomorrowEvents = [];
  try {
    const resp = await bsdFetch(`/events/?date_from=${tomorrow}&date_to=${tomorrow}&limit=200`, env);
    tomorrowEvents = resp.results || [];
  } catch (e) { /* continue */ }

  if (liveEvents.length === 0 && todayEvents.length === 0) return;

  const config = await env.PUSH_SUBS.get('config:scorer_enabled', 'json');
  if (!config || !config.enabled) return;

  const squadsData = await env.PUSH_SUBS.get('config:squads', 'json');
  if (!squadsData || !squadsData.teams) return;

  // Only score goals within the gameweek date range
  if (squadsData.gwStartDate && squadsData.gwEndDate) {
    if (today < squadsData.gwStartDate || today > squadsData.gwEndDate) return;
  }

  const state = (await env.PUSH_SUBS.get('scorer:state', 'json')) || { goalsDetected: [] };
  if (!state.finishedClubs) state.finishedClubs = [];
  const detectedKeys = new Set(state.goalsDetected.map(g => g.key));
  const suppressedKeys = new Set(state.suppressedKeys || []);

  const rffPlayers = buildPlayerIndex(squadsData);

  const seenIds = new Set();
  const allEvents = [...liveEvents, ...todayEvents].filter(e => {
    if (seenIds.has(e.id)) return false;
    seenIds.add(e.id);
    return true;
  });

  // Build club-to-players index
  const clubToPlayers = {};
  for (const p of Object.values(rffPlayers)) {
    if (p.source === 'flashscore') continue;
    const club = p.club.toLowerCase();
    if (!clubToPlayers[club]) clubToPlayers[club] = [];
    clubToPlayers[club].push(p);
  }

  const SKIP_STATUS = new Set(['notstarted', 'not_started', 'cancelled', 'postponed', 'suspended', 'deleted']);
  const relevantEvents = allEvents.filter(e => {
    const home = e.home_team.toLowerCase();
    const away = e.away_team.toLowerCase();
    return !SKIP_STATUS.has(e.status) && (clubToPlayers[home] || clubToPlayers[away]);
  });

  // Detect NEW goals via incident fetches
  // Prioritize live matches over finished ones, skip 0-0, cap at 42
  const IN_PLAY_SET = new Set(['1st_half', '2nd_half', 'halftime']);
  relevantEvents.sort((a, b) => {
    const aLive = IN_PLAY_SET.has(a.status) ? 0 : 1;
    const bLive = IN_PLAY_SET.has(b.status) ? 0 : 1;
    return aLive - bLive;
  });
  const newGoals = [];
  let fetchCount = 0;

  for (const event of relevantEvents) {
    try {
      const totalGoals = (event.home_score || 0) + (event.away_score || 0);
      if (totalGoals === 0) continue;
      if (fetchCount >= 42) break;
      fetchCount++;

      const incidents = await bsdFetch(`/events/${event.id}/incidents/`, env);
      const goals = (incidents.incidents || []).filter(i => i.type === 'goal');

      for (const goal of goals) {
        const player = matchPlayerName(goal.player, rffPlayers);
        if (!player || player.source !== 'bsd') continue;

        const goalKey = `${event.id}_${goal.player}_${goal.minute}`;
        if (detectedKeys.has(goalKey)) continue;
        if (suppressedKeys.has(goalKey)) continue;
        const baseKey = `${event.id}_${goal.player}`;
        const existingCount = state.goalsDetected.filter(g => g.key.startsWith(baseKey)).length;
        const apiCount = goals.filter(g => g.player === goal.player).length;
        if (existingCount >= apiCount) continue;

        const goalInfo = {
          key: goalKey,
          player: player.name,
          rffTeam: player.rffTeam,
          club: player.club,
          minute: goal.minute,
          goalType: goal.goal_type,
          isLeague: player.isLeague,
          homeTeam: event.home_team,
          awayTeam: event.away_team,
          homeScore: event.home_score,
          awayScore: event.away_score,
          eventId: event.id,
          detectedAt: new Date().toISOString(),
        };

        newGoals.push(goalInfo);
        state.goalsDetected.push(goalInfo);
        detectedKeys.add(goalKey);
      }
    } catch (e) { /* skip event */ }
  }

  // Build liveMatches from ALL detected goals (not just fresh incidents)
  const liveMatches = {};
  for (const g of state.goalsDetected) {
    if (!liveMatches[g.rffTeam]) {
      liveMatches[g.rffTeam] = { goals: [], totalGoals: 0, leagueGoals: 0 };
    }
    const isLeague = g.isLeague !== undefined ? g.isLeague : rffPlayers[g.player]?.isLeague ?? true;
    liveMatches[g.rffTeam].goals.push({
      player: g.player,
      club: g.club,
      minute: g.minute,
      goalType: g.goalType,
      isLeague,
      match: `${g.homeTeam} ${g.homeScore}-${g.awayScore} ${g.awayTeam}`,
      eventId: g.eventId,
    });
    liveMatches[g.rffTeam].totalGoals++;
    if (isLeague) liveMatches[g.rffTeam].leagueGoals++;
  }

  // Send notifications for new goals
  for (const goal of newGoals) {
    await sendGoalNotifications(goal, env);
  }

  // Track clubs whose GW match has finished (persists across days)
  const finishedSet = new Set(state.finishedClubs);
  for (const event of relevantEvents) {
    if (event.status === 'finished') {
      const home = event.home_team.toLowerCase();
      const away = event.away_team.toLowerCase();
      if (clubToPlayers[home]) finishedSet.add(event.home_team);
      if (clubToPlayers[away]) finishedSet.add(event.away_team);
    }
  }
  state.finishedClubs = [...finishedSet];

  // Build per-club match status for the app (0s and kick-off times)
  const allSquadClubs = new Set();
  for (const p of Object.values(rffPlayers)) {
    allSquadClubs.add(p.club.toLowerCase());
  }
  const clubStatus = {};
  // Clubs that already finished their GW match always show as finished
  for (const club of finishedSet) {
    clubStatus[club] = { status: 'finished' };
  }
  for (const event of allEvents) {
    const home = event.home_team.toLowerCase();
    const away = event.away_team.toLowerCase();
    const ko = event.event_date ? event.event_date.slice(11, 16) : null;
    if (allSquadClubs.has(home) && !finishedSet.has(event.home_team)) {
      clubStatus[event.home_team] = { status: event.status, kickoff: ko };
    }
    if (allSquadClubs.has(away) && !finishedSet.has(event.away_team)) {
      clubStatus[event.away_team] = { status: event.status, kickoff: ko };
    }
  }
  for (const event of tomorrowEvents) {
    const home = event.home_team.toLowerCase();
    const away = event.away_team.toLowerCase();
    const ko = event.event_date ? event.event_date.slice(11, 16) : null;
    if (allSquadClubs.has(home) && !clubStatus[event.home_team]) {
      clubStatus[event.home_team] = { status: 'tomorrow', kickoff: ko };
    }
    if (allSquadClubs.has(away) && !clubStatus[event.away_team]) {
      clubStatus[event.away_team] = { status: 'tomorrow', kickoff: ko };
    }
  }

  // Build live scores data for the app to consume
  const IN_PLAY = new Set(['1st_half', '2nd_half', 'halftime']);
  const inPlayEvents = relevantEvents.filter(e => IN_PLAY.has(e.status));
  const hasLiveMatches = inPlayEvents.length > 0;

  const activeMatches = inPlayEvents.map(e => ({
    homeTeam: e.home_team,
    awayTeam: e.away_team,
    homeScore: e.home_score,
    awayScore: e.away_score,
    status: e.status,
    minute: e.current_minute || null,
  }));

  const liveScores = {
    active: hasLiveMatches,
    lastCheck: new Date().toISOString(),
    activeMatches,
    matches: liveMatches,
    clubStatus,
    goals: state.goalsDetected.map(g => ({
      player: g.player,
      rffTeam: g.rffTeam,
      club: g.club,
      minute: g.minute,
      match: `${g.homeTeam} ${g.homeScore}-${g.awayScore} ${g.awayTeam}`,
      detectedAt: g.detectedAt || null,
      isLeague: g.isLeague,
    })),
  };

  // Write KV when data changed OR when lastCheck is more than 5 minutes stale
  const prevScores = await env.PUSH_SUBS.get('live:scores', 'json');
  const goalsChanged = !prevScores
    || prevScores.active !== liveScores.active
    || (prevScores.goals || []).length !== liveScores.goals.length
    || JSON.stringify(prevScores.matches) !== JSON.stringify(liveScores.matches)
    || JSON.stringify(prevScores.clubStatus || {}) !== JSON.stringify(liveScores.clubStatus || {});
  const lastCheckStale = !prevScores
    || !prevScores.lastCheck
    || (Date.now() - new Date(prevScores.lastCheck).getTime() > 5 * 60 * 1000);

  if (goalsChanged || lastCheckStale) {
    await env.PUSH_SUBS.put('live:scores', JSON.stringify(liveScores));
  }

  if (newGoals.length > 0) {
    state.lastCheck = new Date().toISOString();
    state.lastLiveCount = liveEvents.length;
    state.lastRelevantCount = relevantEvents.length;
    await env.PUSH_SUBS.put('scorer:state', JSON.stringify(state));
  }
}

async function sendGoalNotifications(goal, env) {
  const list = await env.PUSH_SUBS.list({ prefix: 'sub:' });

  for (const key of list.keys) {
    const val = await env.PUSH_SUBS.get(key.name, 'json');
    if (!val) continue;

    // Find if this subscriber's team has this player
    const squadsData = await env.PUSH_SUBS.get('config:squads', 'json');
    if (!squadsData) continue;

    const teamData = squadsData.teams[val.team];
    if (!teamData) continue;

    const allPlayers = [...teamData.league, ...teamData.cupOnly];
    const hasPlayer = allPlayers.some(p => p.name.toLowerCase() === goal.player.toLowerCase());
    const isOpponentGoal = !hasPlayer;

    // Only notify subscribers whose RFF team has this player OR whose RFF opponent has this player
    // For now, notify anyone whose team contains the scorer
    if (!hasPlayer) continue;

    const matchStr = `${goal.homeTeam} ${goal.homeScore}-${goal.awayScore} ${goal.awayTeam}`;
    const body = `⚽ GOAL! ${goal.player} (${goal.club}) scored in the ${goal.minute}' — ${matchStr}`;

    const payload = JSON.stringify({
      title: 'RFF 26/27 — Live Goal',
      body,
      tag: `live-goal-${goal.key}`,
    });

    try {
      const resp = await sendPush(val.subscription, payload, env);
      if (resp.status === 410) {
        await env.PUSH_SUBS.delete(key.name);
      }
    } catch (e) { /* skip */ }
  }
}

// ─── BSD API helper ───

async function bsdFetch(endpoint, env) {
  const resp = await fetch(`${BSD_BASE}${endpoint}`, {
    headers: { 'Authorization': `Token ${env.BSD_TOKEN}` },
  });
  return resp.json();
}

// ─── Player matching ───

function buildPlayerIndex(squadsData) {
  const players = {};
  for (const [rffTeam, squad] of Object.entries(squadsData.teams)) {
    for (const p of [...squad.league, ...squad.cupOnly]) {
      const isLeague = squad.league.some(lp => lp.name === p.name);
      players[p.name.toLowerCase()] = {
        name: p.name,
        club: p.club,
        rffTeam,
        isLeague,
        source: FLASHSCORE_CLUBS.has(p.club) ? 'flashscore' : 'bsd',
      };
    }
  }
  return players;
}

function matchPlayerName(bsdName, rffPlayers) {
  const lower = bsdName.toLowerCase();
  if (rffPlayers[lower]) return rffPlayers[lower];

  const parts = bsdName.split(/\s+/);
  const surname = parts[parts.length - 1].toLowerCase();
  const initial = parts[0].replace('.', '').toLowerCase();

  for (const [key, player] of Object.entries(rffPlayers)) {
    const pParts = key.split(/\s+/);
    const pSurname = pParts[pParts.length - 1];
    const pInitial = pParts[0][0];
    if (pSurname === surname && pInitial === initial) return player;
    // Handle non-Western name order (e.g. "M. Kim" vs "Kim Min-Su")
    if (pParts[0] === surname && pParts.length > 1 && pParts[1][0] === initial) return player;
  }
  return null;
}

// ─── Web Push crypto ───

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
  const claims = { aud: audience, exp: expiry, sub: 'mailto:rff-notifications@example.com' };

  const headerB64 = base64url(JSON.stringify(header));
  const claimsB64 = base64url(JSON.stringify(claims));
  const unsigned = `${headerB64}.${claimsB64}`;

  const privateKeyRaw = base64urlDecode(env.VAPID_PRIVATE_KEY);
  const key = await crypto.subtle.importKey(
    'pkcs8', convertRawToP256Pkcs8(privateKeyRaw),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']
  );

  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned)
  );

  const token = `${unsigned}.${base64url(new Uint8Array(derToRaw(signature)))}`;
  return { Authorization: `vapid t=${token}, k=${env.VAPID_PUBLIC_KEY}` };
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

// ─── Google Sheets helper ───

async function fetchSheetData(sheetName) {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(sheetName)}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error('Sheet fetch failed: ' + resp.status);
  const text = await resp.text();
  const match = text.match(/google\.visualization\.Query\.setResponse\(([\s\S]*?)\);?$/);
  if (!match) throw new Error('Bad sheet response');
  return JSON.parse(match[1]).table;
}

function sheetCellVal(cell) {
  return cell ? (cell.v ?? '') : '';
}

// ─── Tuesday 9am: GW summary notification ───

async function sendGwSummary(env) {
  try {
    const table = await fetchSheetData('Table');
    const standings = table.rows.map(r => {
      const c = r.c.map(sheetCellVal);
      return { pos: c[0], club: String(c[1]).trim(), pts: Number(c[9]) || 0, gd: Number(c[8]) || 0, pl: Number(c[2]) || 0 };
    });

    const latestGw = standings[0]?.pl || 0;

    let matches = [];
    if (latestGw > 0) {
      try {
        const weekData = await fetchSheetData('Wk ' + latestGw);
        const teamNames = new Set(standings.map(s => s.club));
        for (const row of weekData.rows) {
          const c = row.c.map(sheetCellVal);
          const col0 = String(c[0]).trim();
          const col4 = String(c[4]).trim();
          if (col0 && col4 && teamNames.has(col0) && teamNames.has(col4)) {
            matches.push({ home: col0, hScore: Number(c[1]), away: col4, aScore: Number(c[3]) });
          }
        }
      } catch (e) { /* week sheet not found */ }
    }

    const list = await env.PUSH_SUBS.list({ prefix: 'sub:' });
    let sent = 0;

    for (const key of list.keys) {
      const val = await env.PUSH_SUBS.get(key.name, 'json');
      if (!val || !val.subscription) continue;

      const teamName = val.team;
      const row = standings.find(s => s.club === teamName);
      if (!row) continue;

      const match = matches.find(m => m.home === teamName || m.away === teamName);
      let resultLine = '';
      if (match) {
        const isHome = match.home === teamName;
        const myScore = isHome ? match.hScore : match.aScore;
        const theirScore = isHome ? match.aScore : match.hScore;
        const opponent = isHome ? match.away : match.home;
        const result = myScore > theirScore ? 'won' : myScore < theirScore ? 'lost' : 'drew';
        resultLine = `GW${latestGw}: You ${result} ${myScore}-${theirScore} vs ${opponent}. `;
      }

      const posOrdinal = ordinal(Number(row.pos));
      const body = `${resultLine}You're ${posOrdinal} with ${row.pts}pts (GD ${row.gd > 0 ? '+' : ''}${row.gd}).`;

      try {
        const resp = await sendPush(val.subscription, JSON.stringify({
          title: `📊 GW${latestGw} Wrapped`,
          body,
          tag: `gw-summary-${latestGw}`,
          url: 'https://bigbeefan.github.io/rff-website/#table',
        }), env);
        if (resp.status === 201 || resp.status === 200) sent++;
        if (resp.status === 410 || resp.status === 404) await env.PUSH_SUBS.delete(key.name);
      } catch (e) { /* skip */ }
    }

    console.log(`GW summary sent to ${sent} subscribers`);
  } catch (e) {
    console.error('GW summary error:', e.message);
  }
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// ─── Tuesday 5:30pm: Transfer reminder ───

async function sendTransferReminder(env) {
  try {
    const list = await env.PUSH_SUBS.list({ prefix: 'sub:' });
    let sent = 0;

    for (const key of list.keys) {
      const val = await env.PUSH_SUBS.get(key.name, 'json');
      if (!val || !val.subscription) continue;

      try {
        const resp = await sendPush(val.subscription, JSON.stringify({
          title: '🔄 Transfer Window Opening',
          body: 'The transfer window opens in 30 minutes! Get your transfers ready.',
          tag: 'transfer-window',
          url: 'https://bigbeefan.github.io/rff-website/#squads',
        }), env);
        if (resp.status === 201 || resp.status === 200) sent++;
        if (resp.status === 410 || resp.status === 404) await env.PUSH_SUBS.delete(key.name);
      } catch (e) { /* skip */ }
    }

    console.log(`Transfer reminder sent to ${sent} subscribers`);
  } catch (e) {
    console.error('Transfer reminder error:', e.message);
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}
