const fs = require('fs');
const https = require('https');
const path = require('path');

const WORKER_URL = 'https://rff-push.rff-push.workers.dev';
const SQUADS_FILE = path.join(__dirname, '..', 'rff-squads.json');

async function post(endpoint, data) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(data);
    const url = new URL(WORKER_URL + endpoint);
    const opts = {
      hostname: url.hostname,
      path: url.pathname,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    };
    const req = https.request(opts, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => resolve(JSON.parse(d)));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function get(endpoint) {
  return new Promise((resolve, reject) => {
    https.get(WORKER_URL + endpoint, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => resolve(JSON.parse(d)));
    }).on('error', reject);
  });
}

const cmd = process.argv[2];

(async () => {
  switch (cmd) {
    case 'upload-squads': {
      const squads = JSON.parse(fs.readFileSync(SQUADS_FILE, 'utf8'));
      const result = await post('/update-squads', squads);
      console.log('Squads uploaded:', result);
      break;
    }
    case 'enable': {
      const result = await post('/scorer-toggle', { enabled: true });
      console.log('Scorer enabled:', result);
      break;
    }
    case 'disable': {
      const result = await post('/scorer-toggle', { enabled: false });
      console.log('Scorer disabled:', result);
      break;
    }
    case 'status': {
      const result = await get('/scorer-status');
      console.log('Scorer status:', JSON.stringify(result, null, 2));
      break;
    }
    default:
      console.log(`
RFF Live Scorer Setup
Usage: node setup-scorer.js <command>

Commands:
  upload-squads   Upload rff-squads.json to the worker
  enable          Enable the live scorer cron
  disable         Disable the live scorer cron
  status          Check scorer status
      `);
  }
})();
