const https = require('https');
const fs = require('fs');
const path = require('path');

const BSD_TOKEN = process.env.BSD_TOKEN;
if (!BSD_TOKEN) { console.error('Set BSD_TOKEN env var first'); process.exit(1); }
const BSD_BASE = 'https://sports.bzzoiro.com/api/v2';
const STATE_FILE = path.join(__dirname, 'live-scorer-state.json');
const SQUADS_FILE = path.join(__dirname, 'rff-squads.json');

// BSD league IDs
const BSD_LEAGUES = {
  1: 'Premier League', 12: 'Championship', 86: 'League One', 87: 'League Two',
  91: 'National League', 13: 'Scottish Premiership',
  3: 'La Liga', 5: 'Bundesliga', 4: 'Serie A', 6: 'Ligue 1',
  2: 'Liga Portugal', 11: 'Trendyol Super Lig',
  7: 'Champions League', 8: 'Europa League', 83: 'Conference League',
  38: 'Segunda Division', 94: '2. Bundesliga', 88: 'Liga Portugal 2',
  89: 'Ligue 2', 100: 'Serie B',
};

// Clubs that need Flashscore (Scottish lower + non-league south + lower English non-league)
const FLASHSCORE_CLUBS = new Set([
  'Airdrie', 'Clyde', 'Cove Rangers', 'Dumbarton', 'Dunfermline', 'East Kilbride',
  'Edinburgh City', 'Falkirk', 'Forfar Athletic', 'Greenock Morton', 'Hamilton',
  'Kidderminster', 'Montrose', 'Partick Thistle', 'QOTS', 'Spartans', 'Stranraer',
  'Wealdstone', 'Worthing', 'Yeovil',
]);

function bsdGet(endpoint) {
  return new Promise((resolve, reject) => {
    const url = `${BSD_BASE}${endpoint}`;
    https.get(url, { headers: { 'Authorization': `Token ${BSD_TOKEN}` } }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(`Parse error: ${data.substring(0, 200)}`)); }
      });
    }).on('error', reject);
  });
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch { return { matches: {}, goalsDetected: [], lastCheck: null }; }
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function loadSquads() {
  const data = JSON.parse(fs.readFileSync(SQUADS_FILE, 'utf8'));
  const players = {};
  for (const [rffTeam, squad] of Object.entries(data.teams)) {
    for (const p of [...squad.league, ...squad.cupOnly]) {
      const isLeague = squad.league.includes(p);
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

// Normalise BSD player names (e.g. "N. Jackson" -> try to match "Nicolas Jackson")
function normaliseShortName(shortName) {
  return shortName.replace(/\./g, '').trim().toLowerCase();
}

function matchPlayerName(bsdName, rffPlayers) {
  const lower = bsdName.toLowerCase();
  // Direct match
  if (rffPlayers[lower]) return rffPlayers[lower];

  // BSD uses short names like "N. Jackson" — match on surname
  const parts = bsdName.split(/\s+/);
  const surname = parts[parts.length - 1].toLowerCase();
  const initial = parts[0].replace('.', '').toLowerCase();

  for (const [key, player] of Object.entries(rffPlayers)) {
    const pParts = key.split(/\s+/);
    const pSurname = pParts[pParts.length - 1];
    const pInitial = pParts[0][0];
    if (pSurname === surname && pInitial === initial) return player;
  }
  return null;
}

async function checkLiveMatches() {
  const state = loadState();
  const rffPlayers = loadSquads();
  const bsdPlayers = Object.values(rffPlayers).filter(p => p.source === 'bsd');
  const flashPlayers = Object.values(rffPlayers).filter(p => p.source === 'flashscore');

  console.log(`\n=== BSD Live Scorer — ${new Date().toUTCString()} ===`);
  console.log(`Tracking ${bsdPlayers.length} players via BSD API, ${flashPlayers.length} via Flashscore`);

  // 1. Get live events
  let liveEvents = [];
  try {
    const live = await bsdGet('/events/live/');
    liveEvents = live.results || [];
    console.log(`\nLive matches: ${liveEvents.length}`);
  } catch (e) {
    console.error('Error fetching live events:', e.message);
  }

  // 2. Also get today's events (for recently finished ones)
  const today = new Date().toISOString().split('T')[0];
  let todayEvents = [];
  try {
    const todayData = await bsdGet(`/events/?date_from=${today}&date_to=${today}&limit=200`);
    todayEvents = todayData.results || [];
    console.log(`Today's total matches: ${todayEvents.length}`);
  } catch (e) {
    console.error('Error fetching today events:', e.message);
  }

  const allEvents = [...liveEvents, ...todayEvents];
  const seenIds = new Set();
  const uniqueEvents = allEvents.filter(e => {
    if (seenIds.has(e.id)) return false;
    seenIds.add(e.id);
    return true;
  });

  // 3. Find events where RFF players' clubs are playing
  const clubToPlayers = {};
  for (const p of bsdPlayers) {
    const club = p.club.toLowerCase();
    if (!clubToPlayers[club]) clubToPlayers[club] = [];
    clubToPlayers[club].push(p);
  }

  const relevantEvents = uniqueEvents.filter(e => {
    const home = e.home_team.toLowerCase();
    const away = e.away_team.toLowerCase();
    return clubToPlayers[home] || clubToPlayers[away];
  });

  console.log(`Relevant matches (with RFF players' clubs): ${relevantEvents.length}`);

  // 4. Check incidents for each relevant event
  const newGoals = [];
  for (const event of relevantEvents) {
    if (event.status !== 'live' && event.status !== 'finished') continue;

    try {
      const incidents = await bsdGet(`/events/${event.id}/incidents/`);
      const goals = (incidents.incidents || []).filter(i => i.type === 'goal');

      for (const goal of goals) {
        const player = matchPlayerName(goal.player, rffPlayers);
        if (!player || player.source !== 'bsd') continue;

        const goalKey = `${event.id}_${goal.player}_${goal.minute}`;
        const alreadyDetected = state.goalsDetected.some(g => g.key === goalKey);
        if (alreadyDetected) continue;

        const matchStr = `${event.home_team} ${event.home_score}-${event.away_score} ${event.away_team}`;
        const goalInfo = {
          key: goalKey,
          player: player.name,
          rffTeam: player.rffTeam,
          club: player.club,
          minute: goal.minute,
          goalType: goal.goal_type,
          match: matchStr,
          eventId: event.id,
          status: event.status,
          detectedAt: new Date().toISOString(),
          notificationSent: false,
        };

        newGoals.push(goalInfo);
        state.goalsDetected.push(goalInfo);
        console.log(`\n⚽ GOAL! ${player.name} (${player.club}) — ${goal.minute}' — ${matchStr}`);
        console.log(`   RFF Team: ${player.rffTeam} | Type: ${goal.goal_type}`);
      }
    } catch (e) {
      console.error(`Error checking incidents for ${event.home_team} vs ${event.away_team}:`, e.message);
    }
  }

  // 5. Report flashscore-needed players if they have matches today
  if (flashPlayers.length > 0) {
    console.log(`\n--- Flashscore needed for ${flashPlayers.length} players ---`);
    const flashByClub = {};
    for (const p of flashPlayers) {
      if (!flashByClub[p.club]) flashByClub[p.club] = [];
      flashByClub[p.club].push(p.name);
    }
    for (const [club, players] of Object.entries(flashByClub)) {
      console.log(`  ${club}: ${players.join(', ')}`);
    }
  }

  state.lastCheck = new Date().toISOString();
  saveState(state);

  console.log(`\nTotal goals detected this session: ${state.goalsDetected.length}`);
  console.log(`New goals this check: ${newGoals.length}`);

  return { newGoals, flashPlayers, state };
}

// Send push notification for a goal
async function sendGoalNotification(goal) {
  return new Promise((resolve, reject) => {
    const { execSync } = require('child_process');
    const msg = `⚽ ${goal.player} (${goal.club}) scored in the ${goal.minute}' — ${goal.match}`;
    try {
      execSync(`node "${path.join(__dirname, 'send-notification.js')}" "${goal.rffTeam}" "${msg}"`, {
        cwd: __dirname,
        stdio: 'inherit',
      });
      goal.notificationSent = true;
      resolve();
    } catch (e) {
      console.error(`Notification failed for ${goal.rffTeam}:`, e.message);
      reject(e);
    }
  });
}

// Main loop
async function run(opts = {}) {
  const { loop = false, interval = 120, notify = true } = opts;

  do {
    try {
      const { newGoals, state } = await checkLiveMatches();

      if (notify && newGoals.length > 0) {
        for (const goal of newGoals) {
          console.log(`\nSending notification for ${goal.player} goal to ${goal.rffTeam}...`);
          await sendGoalNotification(goal);
        }
        saveState(state);
      }
    } catch (e) {
      console.error('Error in check cycle:', e.message);
    }

    if (loop) {
      console.log(`\nNext check in ${interval}s...`);
      await new Promise(r => setTimeout(r, interval * 1000));
    }
  } while (loop);
}

// CLI
const args = process.argv.slice(2);
const loop = args.includes('--loop');
const noNotify = args.includes('--no-notify');
const interval = args.includes('--interval') ? parseInt(args[args.indexOf('--interval') + 1]) : 120;

if (args.includes('--help')) {
  console.log(`
BSD Live Scorer for RFF 26/27
Usage: BSD_TOKEN=<token> node bsd-live-scorer.js [options]

Options:
  --loop          Run continuously (default: single check)
  --interval N    Seconds between checks in loop mode (default: 120)
  --no-notify     Don't send push notifications
  --help          Show this help

Set BSD_TOKEN env var before running. 84 clubs via BSD API,
20 clubs in Scottish lower leagues need Flashscore.
  `);
  process.exit(0);
}

run({ loop, interval, notify: !noNotify });
