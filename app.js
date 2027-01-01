// ── Config ─────────────────────────────────────────
const SHEET_ID = '1bVZCJROYXizZ2KNMu8QSSzBMef2NlxYkwlKRmkixEaM';
const MAX_WEEKS = 30;
const VAPID_PUBLIC_KEY = 'BHdSINFSt3Du_7BnTQabp9EWxBn1gwH7PMmWTOgElEr6wq3r7vOUf5B7sPkSmooUiNEpW-q-4FsSTY_H8dawVEY';
const PUSH_API = 'https://rff-push.rff-push.workers.dev';

// ── Team colours ──────────────────────────────────
const TEAM_COLORS = {
  'The (C)amp Town Ladies': '#e74c3c',
  'Urawa Red Simons': '#ff6b6b',
  'Wardynamo Kyiv': '#2ecc71',
  'Bolton Fondlers': '#27ae60',
  'Boltom Fondlers': '#27ae60',
  'Levski SOFia': '#e67e22',
  'eBBFleet United': '#1abc9c',
  'Torkey': '#f39c12',
  'Wender Bremban': '#3498db',
  'Rob Robi Mikel': '#95a5a6',
  'Inter MilAndy': '#2980b9',
  'GazzatasaJay': '#9b59b6',
  'Glennoble Foot 38': '#636e72',
  'AC MilAnthony': '#e84393',
  'Pabloca Juniors': '#0984e3',
  'Diogo Jota20 FC': '#fdcb6e',
  'Peter Griffinternazionale': '#6c5ce7',
  'Peter GriffInternazionale': '#6c5ce7',
};

function teamColor(name) {
  return TEAM_COLORS[name] || '#58a6ff';
}

// ── Google Sheets fetch ───────────────────────────
async function fetchSheet(sheetName) {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(sheetName)}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(resp.status);
  const text = await resp.text();
  const match = text.match(/google\.visualization\.Query\.setResponse\(([\s\S]*?)\);?$/);
  if (!match) throw new Error('Bad response');
  return JSON.parse(match[1]).table;
}

function cellVal(cell) {
  return cell ? (cell.v ?? '') : '';
}

// ── Parsers ───────────────────────────────────────
function parseTable(table) {
  return table.rows.map(r => {
    const c = r.c.map(cellVal);
    return {
      pos: c[0],
      club: c[1],
      pl: Number(c[2]) || 0,
      w: Number(c[3]) || 0,
      d: Number(c[4]) || 0,
      l: Number(c[5]) || 0,
      f: Number(c[6]) || 0,
      a: Number(c[7]) || 0,
      gd: Number(c[8]) || 0,
      pts: Number(c[9]) || 0,
      form: [c[10], c[11], c[12], c[13], c[14]].filter(v => 'WDL'.includes(v)),
    };
  });
}

function parseWeek(table, teamSet) {
  const matches = [];
  let current = null;
  let playerIdx = 0;
  for (const row of table.rows) {
    const c = row.c.map(cellVal);
    const col0 = String(c[0]).trim();
    const col4 = String(c[4]).trim();
    if (col0 && col4 && teamSet.has(col0) && teamSet.has(col4)) {
      current = {
        home: col0,
        hScore: Number(c[1]),
        away: col4,
        aScore: Number(c[3]),
        homeScorers: [],
        awayScorers: [],
        homePlayers: [],
        awayPlayers: [],
      };
      playerIdx = 0;
      matches.push(current);
    } else if (current && col0) {
      playerIdx++;
      const hGoals = Number(c[1]) || 0;
      const aGoals = Number(c[3]) || 0;
      if (hGoals > 0) current.homeScorers.push({ name: col0, goals: hGoals });
      if (aGoals > 0 && col4) current.awayScorers.push({ name: col4, goals: aGoals });
      if (playerIdx <= 5) {
        current.homePlayers.push({ name: col0, goals: hGoals });
        if (col4) current.awayPlayers.push({ name: col4, goals: aGoals });
      }
    }
  }
  const allZero = matches.every(m => m.hScore === 0 && m.aScore === 0);
  const noScorers = matches.every(m => m.homeScorers.length === 0 && m.awayScorers.length === 0);
  if (allZero && noScorers && matches.length > 0) {
    matches.forEach(m => { m.hScore = null; m.aScore = null; });
  }
  return matches;
}

function parsePlayerList(table) {
  return table.rows.map(r => {
    const c = r.c.map(cellVal);
    return {
      name: String(c[0]).trim(),
      total: Number(c[1]) || 0,
      team: String(c[2]).trim(),
    };
  }).filter(p => p.name && p.total > 0);
}

function parseSquads(table) {
  const squads = [];
  for (let i = 1; i < table.rows.length; i++) {
    const c = table.rows[i].c.map(cellVal);
    const team = String(c[0]).trim();
    if (!team) continue;
    const players = [];
    for (let r = 1; r <= 8; r++) {
      const name = String(c[r] || '').trim();
      if (name) players.push({ name, round: r });
    }
    if (players.length > 0) squads.push({ team, players });
  }
  return squads;
}

function parseSquadsFromWeek(table, teamSet) {
  const squads = {};
  let currentHome = null, currentAway = null;
  let homeIdx = 0, awayIdx = 0;
  for (const row of table.rows) {
    const c = row.c.map(cellVal);
    const col0 = String(c[0]).trim();
    const col4 = String(c[4]).trim();
    if (col0 && col4 && teamSet.has(col0) && teamSet.has(col4)) {
      currentHome = col0;
      currentAway = col4;
      homeIdx = 0;
      awayIdx = 0;
      if (!squads[currentHome]) squads[currentHome] = [];
      if (!squads[currentAway]) squads[currentAway] = [];
    } else if (currentHome) {
      if (col0) { homeIdx++; squads[currentHome].push({ name: col0, pos: homeIdx }); }
      if (col4) { awayIdx++; squads[currentAway].push({ name: col4, pos: awayIdx }); }
    }
  }
  return Object.entries(squads)
    .map(([team, players]) => ({ team, players }))
    .sort((a, b) => a.team.localeCompare(b.team));
}

function parseGazette(table) {
  return table.rows.map((r, i) => {
    const c = r.c.map(cellVal);
    return { week: i + 1, title: String(c[0]), url: String(c[1]) };
  }).filter(g => g.url);
}

function parseFixtureList(table) {
  const fixtures = {};
  for (const row of table.rows) {
    const c = row.c.map(cellVal);
    const week = Number(c[0]);
    const home = String(c[1]).trim();
    const away = String(c[2]).trim();
    if (week && home && away) {
      if (!fixtures[week]) fixtures[week] = [];
      fixtures[week].push({ home, away });
    }
  }
  return fixtures;
}

function parseSchedule(table) {
  const schedule = {};
  const parseGDate = (s) => {
    const m = String(s).match(/Date\((\d+),(\d+),(\d+)\)/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]), Number(m[3]));
  };
  for (const row of table.rows) {
    const c = row.c.map(cellVal);
    const week = Number(c[3]);
    if (!week) continue;
    schedule[week] = { start: parseGDate(c[0]), end: parseGDate(c[1]) };
  }
  return schedule;
}

function formatDateRange(sched) {
  if (!sched || !sched.start) return '';
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const s = sched.start;
  const e = sched.end;
  const sStr = `${s.getDate()} ${months[s.getMonth()]}`;
  if (!e) return sStr;
  if (s.getMonth() === e.getMonth()) return `${s.getDate()}–${e.getDate()} ${months[s.getMonth()]}`;
  return `${sStr} – ${e.getDate()} ${months[e.getMonth()]}`;
}

function getH2H(teamA, teamB) {
  const results = [];
  const weeks = Object.keys(DATA.fixtures).map(Number).sort((a, b) => a - b);
  for (const w of weeks) {
    for (const m of DATA.fixtures[w]) {
      if (m.upcoming) continue;
      if (m.hScore === null) continue;
      if ((m.home === teamA && m.away === teamB) || (m.home === teamB && m.away === teamA)) {
        results.push({ week: w, home: m.home, away: m.away, hScore: m.hScore, aScore: m.aScore });
      }
    }
  }
  return results;
}

function buildTeamStats(teamName) {
  const tableRow = DATA.table.find(t => t.club === teamName);
  const squad = DATA.squads.find(s => s.team === teamName);
  const results = [];
  const weekScores = {};
  const playerGoals = {};
  const weeks = Object.keys(DATA.fixtures).map(Number).sort((a, b) => a - b);

  for (const w of weeks) {
    for (const m of DATA.fixtures[w]) {
      if (m.upcoming || m.hScore === null) continue;
      if (m.home === teamName) {
        results.push({ week: w, opponent: m.away, goalsFor: m.hScore, goalsAgainst: m.aScore, home: true });
        weekScores[w] = (weekScores[w] || 0) + m.hScore;
        for (const p of (m.homePlayers || [])) {
          if (p.goals > 0) playerGoals[p.name] = (playerGoals[p.name] || 0) + p.goals;
        }
      } else if (m.away === teamName) {
        results.push({ week: w, opponent: m.home, goalsFor: m.aScore, goalsAgainst: m.hScore, home: false });
        weekScores[w] = (weekScores[w] || 0) + m.aScore;
        for (const p of (m.awayPlayers || [])) {
          if (p.goals > 0) playerGoals[p.name] = (playerGoals[p.name] || 0) + p.goals;
        }
      }
    }
  }

  let bestWeek = { week: 0, goals: 0 };
  for (const [w, g] of Object.entries(weekScores)) {
    if (g > bestWeek.goals) bestWeek = { week: Number(w), goals: g };
  }

  let biggestWin = null;
  for (const r of results) {
    const margin = r.goalsFor - r.goalsAgainst;
    if (margin > 0 && (!biggestWin || margin > biggestWin.margin)) {
      biggestWin = { ...r, margin };
    }
  }

  const cleanSheets = results.filter(r => r.goalsAgainst === 0).length;
  const topScorers = Object.entries(playerGoals)
    .map(([name, goals]) => ({ name, goals }))
    .sort((a, b) => b.goals - a.goals);

  return { tableRow, squad, results, bestWeek, biggestWin, cleanSheets, topScorers, weekScores };
}

// ── Data store ────────────────────────────────────
let DATA = { table: [], fixtures: {}, squads: [], cup: [], gazette: [], players: [], fixtureList: {}, schedule: {}, clubLookup: {}, clubStatus: {} };
let currentGw = 1;
let teamSet = new Set();
let liveRefreshTimer = null;

// ── Live scoring overlay ─────────────────────────
async function fetchLiveData() {
  try {
    const resp = await fetch(PUSH_API + '/live-scores?t=' + Date.now());
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data.lastCheck) return null;
    const age = Date.now() - new Date(data.lastCheck).getTime();
    if (age > 10 * 60 * 1000) return null;
    return data;
  } catch {
    return null;
  }
}

function applyLiveData(live) {
  if (!live) return false;

  if (live.clubStatus) DATA.clubStatus = live.clubStatus;

  renderVidiprinter(live.goals || []);

  const hasGoals = live.matches && Object.keys(live.matches).length > 0;
  const hasActiveMatches = live.activeMatches && live.activeMatches.length > 0;
  if (!hasGoals && !hasActiveMatches) return false;

  // Build goal counts per RFF team
  const liveGoalsByTeam = {};
  if (hasGoals) {
    for (const [rffTeam, matchData] of Object.entries(live.matches)) {
      liveGoalsByTeam[rffTeam] = {
        leagueGoals: matchData.goals.filter(g => g.isLeague).length,
        allGoals: matchData.goals.length,
        goals: matchData.goals,
      };
    }
  }

  // Update fixture cards — current GW plus past GWs with unfilled scores
  const gwsToUpdate = new Set([currentGw]);
  for (const gw of Object.keys(DATA.fixtures)) {
    const gwNum = Number(gw);
    if (gwNum < currentGw) {
      const gwMatches = DATA.fixtures[gw];
      if (gwMatches && gwMatches.some(m => m.hScore === null)) gwsToUpdate.add(gwNum);
    }
  }

  for (const gw of gwsToUpdate) {
    const matches = DATA.fixtures[gw];
    if (!matches) continue;
    let anyLive = false;
    const isLiveGw = gw === DATA.squadsGameweek;
    for (const m of matches) {
      if (m._origHScore !== undefined) m.hScore = m._origHScore;
      if (m._origAScore !== undefined) m.aScore = m._origAScore;
      for (const p of (m.homePlayers || [])) {
        if (p._origGoals !== undefined) p.goals = p._origGoals;
      }
      for (const p of (m.awayPlayers || [])) {
        if (p._origGoals !== undefined) p.goals = p._origGoals;
      }
      m.homePlayers = (m.homePlayers || []).filter(p => !p._live);
      m.awayPlayers = (m.awayPlayers || []).filter(p => !p._live);
      m.live = false;

      const hLive = liveGoalsByTeam[m.home];
      const aLive = liveGoalsByTeam[m.away];

      if (hLive || aLive) {
        anyLive = true;
        m.live = true;

        if (hLive) {
          if (m._origHScore === undefined) m._origHScore = m.hScore;
          const playerCounts = {};
          for (const g of hLive.goals) {
            playerCounts[g.player] = (playerCounts[g.player] || 0) + 1;
          }
          for (const [player, count] of Object.entries(playerCounts)) {
            const existing = m.homePlayers.find(p => p.name.replace(/\s*\(.*?\)\s*$/, '') === player);
            if (existing) {
              if (existing._origGoals === undefined) existing._origGoals = existing.goals;
              existing.goals = (isLiveGw ? 0 : existing._origGoals) + count;
            } else {
              m.homePlayers.push({ name: player, goals: count, _live: true });
            }
          }
          m.hScore = (isLiveGw ? 0 : (m._origHScore || 0)) + hLive.leagueGoals;
        } else {
          if (m._origHScore === undefined) m._origHScore = m.hScore;
          m.hScore = isLiveGw ? 0 : (m._origHScore || 0);
        }

        if (aLive) {
          if (m._origAScore === undefined) m._origAScore = m.aScore;
          const playerCounts = {};
          for (const g of aLive.goals) {
            playerCounts[g.player] = (playerCounts[g.player] || 0) + 1;
          }
          for (const [player, count] of Object.entries(playerCounts)) {
            const existing = m.awayPlayers.find(p => p.name.replace(/\s*\(.*?\)\s*$/, '') === player);
            if (existing) {
              if (existing._origGoals === undefined) existing._origGoals = existing.goals;
              existing.goals = (isLiveGw ? 0 : existing._origGoals) + count;
            } else {
              m.awayPlayers.push({ name: player, goals: count, _live: true });
            }
          }
          m.aScore = (isLiveGw ? 0 : (m._origAScore || 0)) + aLive.leagueGoals;
        } else {
          if (m._origAScore === undefined) m._origAScore = m.aScore;
          m.aScore = isLiveGw ? 0 : (m._origAScore || 0);
        }
      }
    }
    if (anyLive && gw === currentGw) renderFixtures(currentGw);
  }

  // Update top scorers with live goals (totals + bar chart)
  if (DATA.players && DATA.players.length > 0 && hasGoals) {
    for (const p of DATA.players) {
      if (p._origTotal !== undefined) p.total = p._origTotal;
      if (p._origWeekly) p.weeklyGoals = [...p._origWeekly];
    }
    DATA.players = DATA.players.filter(p => !p._live);

    const liveGW = (DATA.totalWeeks || 0) + 1;
    for (const [rffTeam, matchData] of Object.entries(live.matches)) {
      const playerCounts = {};
      for (const g of matchData.goals) {
        playerCounts[g.player] = (playerCounts[g.player] || 0) + 1;
      }
      for (const [player, count] of Object.entries(playerCounts)) {
        const rffTeamLower = rffTeam.toLowerCase();
        const scorer = DATA.players.find(p => {
          if (p.team.toLowerCase() !== rffTeamLower) return false;
          if (p.name === player) return true;
          const baseName = p.name.replace(/\s*\(.*?\)\s*$/, '');
          return baseName === player;
        });
        if (scorer) {
          if (scorer._origTotal === undefined) scorer._origTotal = scorer.total;
          if (!scorer._origWeekly) scorer._origWeekly = [...(scorer.weeklyGoals || [])];
          scorer.total = scorer._origTotal + count;
          while (scorer.weeklyGoals.length < liveGW) scorer.weeklyGoals.push(0);
          scorer.weeklyGoals[liveGW - 1] = count;
        } else {
          const wg = Array(liveGW).fill(0);
          wg[liveGW - 1] = count;
          DATA.players.push({
            name: player, total: count, team: rffTeam,
            weeklyGoals: wg, _origTotal: 0, _live: true,
          });
        }
      }
    }
    DATA.players.sort((a, b) => b.total - a.total);
    renderScorers();
  }

  // Recalculate league table with live scores
  if (DATA.table && DATA.table.length > 0 && hasGoals) {
    for (const t of DATA.table) {
      if (!t._orig) {
        t._orig = { pts: t.pts, f: t.f, a: t.a, gd: t.gd, w: t.w, d: t.d, l: t.l, pl: t.pl };
      } else {
        Object.assign(t, t._orig);
      }
    }
    const liveMatches = DATA.fixtures[DATA.squadsGameweek || currentGw];
    if (liveMatches) {
      for (const m of liveMatches) {
        if (!m.live) continue;
        const hRow = DATA.table.find(t => t.club === m.home);
        const aRow = DATA.table.find(t => t.club === m.away);
        const hLive = liveGoalsByTeam[m.home];
        const aLive = liveGoalsByTeam[m.away];
        const hGoals = hLive ? hLive.leagueGoals : 0;
        const aGoals = aLive ? aLive.leagueGoals : 0;
        if (hRow) {
          hRow.f += hGoals; hRow.a += aGoals; hRow.gd = hRow.f - hRow.a;
          if (hGoals > aGoals) { hRow.w++; hRow.pts += 3; }
          else if (hGoals === aGoals) { hRow.d++; hRow.pts += 1; }
          else { hRow.l++; }
          hRow.pl++;
        }
        if (aRow) {
          aRow.f += aGoals; aRow.a += hGoals; aRow.gd = aRow.f - aRow.a;
          if (aGoals > hGoals) { aRow.w++; aRow.pts += 3; }
          else if (aGoals === hGoals) { aRow.d++; aRow.pts += 1; }
          else { aRow.l++; }
          aRow.pl++;
        }
      }
    }
    DATA.table.sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.f - a.f);
    DATA.table.forEach((t, i) => t.pos = i + 1);
    renderTable();
  }

  // Show or clear live indicator
  const statusEl = document.querySelector('.gameweek-label');
  if (statusEl) {
    if (live.active) {
      statusEl.innerHTML = '<span class="live-badge"><span class="live-dot"></span>LIVE</span> Gameweek ' + currentGw;
    } else {
      statusEl.textContent = 'Gameweek ' + currentGw;
    }
  }

  return true;
}

function startLivePolling() {
  if (liveRefreshTimer) return;
  liveRefreshTimer = setInterval(async () => {
    const fresh = await fetchLiveData();
    if (fresh) applyLiveData(fresh);
  }, 60000);
}

// ── Fallback cup data (can't parse colours from API) ──
// MMH Cup: last-man-standing — eliminated if none of your 8 players score
const FALLBACK_CUP = {
  totalWeeks: 19,
  teams: [
    { name: 'AC MilAnthony', eliminatedWeek: null },
    { name: 'Inter MilAndy', eliminatedWeek: null },
    { name: 'Levski SOFia', eliminatedWeek: null },
    { name: 'The (C)amp Town Ladies', eliminatedWeek: 17 },
    { name: 'GazzatasaJay', eliminatedWeek: 9 },
    { name: 'Urawa Red Simons', eliminatedWeek: 9 },
    { name: 'eBBFleet United', eliminatedWeek: 5 },
    { name: 'Torkey', eliminatedWeek: 5 },
    { name: 'Wender Bremban', eliminatedWeek: 5 },
    { name: 'Diogo Jota20 FC', eliminatedWeek: 3 },
    { name: 'Rob Robi Mikel', eliminatedWeek: 3 },
    { name: 'Wardynamo Kyiv', eliminatedWeek: 3 },
    { name: 'Glennoble Foot 38', eliminatedWeek: 2 },
    { name: 'Boltom Fondlers', eliminatedWeek: 1 },
    { name: 'Pabloca Juniors', eliminatedWeek: 1 },
    { name: 'Peter Griffinternazionale', eliminatedWeek: 1 },
  ],
};

// ── Live data fetching ────────────────────────────
async function fetchAllData() {
  setStatus('Loading live data…');

  try {
    const tableData = await fetchSheet('Table');
    DATA.table = parseTable(tableData);
    teamSet = new Set(DATA.table.map(t => t.club));
    // also add common typo variants to the lookup set
    for (const name of [...teamSet]) {
      teamSet.add(name);
    }
    renderTable();
    setStatus('Table loaded — fetching fixtures…');
  } catch {
    setStatus('Could not connect to sheet — using cached data');
    return;
  }

  // Build an expanded team set that includes known variants
  const expandedTeamSet = new Set(teamSet);
  expandedTeamSet.add('Boltom Fondlers');
  expandedTeamSet.add('Peter GriffInternazionale');

  // Fetch weeks in parallel
  const weekPromises = [];
  for (let w = 1; w <= MAX_WEEKS; w++) {
    weekPromises.push(
      fetchSheet('Wk ' + w)
        .then(t => ({ week: w, data: t }))
        .catch(() => null)
    );
  }

  const [squadsResult, gazetteResult, playerListResult, fixtureListResult, scheduleResult, ...weekResults] = await Promise.all([
    fetchSheet('Draft Squads').catch(() => null),
    fetchSheet('RFF Gazette').catch(() => null),
    fetchSheet('Master Player List').catch(() => null),
    fetchSheet('Fixtures').catch(() => null),
    fetchSheet('Schedule').catch(() => null),
    ...weekPromises,
  ]);

  // Load club lookup + squads from rff-squads.json
  let jsonSquads = null;
  try {
    const sqResp = await fetch('rff-squads.json?t=' + Date.now());
    if (sqResp.ok) {
      const sqData = await sqResp.json();
      DATA.squadsGameweek = sqData.gameweek || 0;
      const lookup = {};
      const squadsFromJson = [];
      for (const [team, roster] of Object.entries(sqData.teams || {})) {
        const players = [];
        (roster.league || []).forEach((p, i) => {
          lookup[p.name] = { club: p.club, team };
          players.push({ name: `${p.name} (${p.club})`, pos: i + 1 });
        });
        (roster.cupOnly || []).forEach((p, i) => {
          lookup[p.name] = { club: p.club, team };
          players.push({ name: `${p.name} (${p.club})`, pos: 6 + i });
        });
        squadsFromJson.push({ team, players });
      }
      DATA.clubLookup = lookup;
      DATA.kickoffs = sqData.kickoffs || {};
      jsonSquads = squadsFromJson.sort((a, b) => a.team.localeCompare(b.team));
    }
  } catch (e) { /* non-critical */ }

  // Parse weeks
  DATA.fixtures = {};
  let latestPlayedWeek = 0;
  let latestWeekData = null;
  for (const result of weekResults) {
    if (!result) continue;
    const matches = parseWeek(result.data, expandedTeamSet);
    if (matches.length > 0) {
      DATA.fixtures[result.week] = matches;
      if (matches.some(m => m.hScore !== null)) {
        if (result.week > latestPlayedWeek) {
          latestPlayedWeek = result.week;
          latestWeekData = result.data;
        }
      }
    }
  }
  if (fixtureListResult) DATA.fixtureList = parseFixtureList(fixtureListResult);
  if (scheduleResult) DATA.schedule = parseSchedule(scheduleResult);

  for (let w = 1; w <= MAX_WEEKS; w++) {
    if (!DATA.fixtures[w] && DATA.fixtureList[w]) {
      DATA.fixtures[w] = DATA.fixtureList[w].map(f => ({
        home: f.home, away: f.away,
        hScore: null, aScore: null,
        homeScorers: [], awayScorers: [],
        homePlayers: [], awayPlayers: [],
        upcoming: true,
      }));
    }
  }

  // Default to current/active gameweek: if latest played week is complete, show next
  if (latestPlayedWeek && DATA.fixtures[latestPlayedWeek]) {
    const allPlayed = DATA.fixtures[latestPlayedWeek].every(m => m.hScore !== null);
    const nextWeek = latestPlayedWeek + 1;
    if (allPlayed && (DATA.fixtures[nextWeek] || DATA.fixtureList?.[nextWeek])) {
      currentGw = nextWeek;
    } else {
      currentGw = latestPlayedWeek;
    }
  } else {
    currentGw = latestPlayedWeek || 1;
  }
  if (DATA.squadsGameweek && DATA.fixtures[DATA.squadsGameweek]) {
    currentGw = DATA.squadsGameweek;
  }
  renderGwSelector();
  renderFixtures(currentGw);

  // Parse squads — prefer rff-squads.json (always current), fall back to sheet data
  if (jsonSquads) {
    DATA.squads = jsonSquads;
    populateSquadTeamSelect();
    renderSquads();
  } else if (latestWeekData) {
    DATA.squads = parseSquadsFromWeek(latestWeekData, expandedTeamSet);
    populateSquadTeamSelect();
    renderSquads();
  } else if (squadsResult) {
    DATA.squads = parseSquads(squadsResult);
    populateSquadTeamSelect();
    renderSquads();
  }

  // Populate upcoming fixtures with squad players
  if (DATA.squads) {
    const squadMap = {};
    for (const s of DATA.squads) {
      squadMap[s.team] = s.players.filter(p => p.pos <= 5).map(p => ({
        name: p.name.replace(/\s*\(.*?\)\s*$/, ''),
        goals: 0
      }));
    }
    for (const matches of Object.values(DATA.fixtures)) {
      for (const m of matches) {
        if (m.homePlayers.length === 0 && squadMap[m.home]) {
          m.homePlayers = squadMap[m.home].map(p => ({...p}));
        }
        if (m.awayPlayers.length === 0 && squadMap[m.away]) {
          m.awayPlayers = squadMap[m.away].map(p => ({...p}));
        }
      }
    }
    renderFixtures(currentGw);
  }

  // Parse gazette
  if (gazetteResult) {
    DATA.gazette = parseGazette(gazetteResult);
    renderGazette();
  }

  // Parse player list and enrich with per-week goals from fixtures
  if (playerListResult) {
    DATA.players = parsePlayerList(playerListResult);
    const weekGoals = {};
    for (const [wk, matches] of Object.entries(DATA.fixtures)) {
      const w = Number(wk);
      for (const m of matches) {
        for (const p of (m.homePlayers || [])) {
          if (p.goals > 0) {
            const key = p.name + '|' + m.home;
            if (!weekGoals[key]) weekGoals[key] = { name: p.name, team: m.home, weeks: {} };
            weekGoals[key].weeks[w] = (weekGoals[key].weeks[w] || 0) + p.goals;
          }
        }
        for (const p of (m.awayPlayers || [])) {
          if (p.goals > 0) {
            const key = p.name + '|' + m.away;
            if (!weekGoals[key]) weekGoals[key] = { name: p.name, team: m.away, weeks: {} };
            weekGoals[key].weeks[w] = (weekGoals[key].weeks[w] || 0) + p.goals;
          }
        }
      }
    }
    const totalWeeks = latestPlayedWeek || 1;
    for (const p of DATA.players) {
      const key = p.name + '|' + p.team;
      const keyLower = key.toLowerCase();
      const pBase = p.name.replace(/\s*\(.*?\)\s*$/, '').toLowerCase();
      const pTeamLower = p.team.toLowerCase();
      const wg = weekGoals[key] || Object.values(weekGoals).find(w => (w.name + '|' + w.team).toLowerCase() === keyLower) || Object.values(weekGoals).find(w => w.name.replace(/\s*\(.*?\)\s*$/, '').toLowerCase() === pBase && w.team.toLowerCase() === pTeamLower);
      p.weeklyGoals = [];
      for (let w = 1; w <= totalWeeks; w++) {
        p.weeklyGoals.push(wg ? (wg.weeks[w] || 0) : 0);
      }
    }
    DATA.totalWeeks = totalWeeks;
    renderScorers();
  }

  // Cup stays as fallback
  DATA.cup = FALLBACK_CUP;
  renderCup();

  const weekCount = Object.keys(DATA.fixtures).length;
  setStatus(`Live — ${DATA.table.length} teams, ${weekCount} gameweeks`);

  // Start live scoring — always poll, overlay when active
  const live = await fetchLiveData();
  if (live) applyLiveData(live);
  startLivePolling();
}

function setStatus(msg) {
  const label = document.querySelector('.gameweek-label');
  if (label) label.textContent = msg;
}

// ── Renderers ─────────────────────────────────────
function renderTable() {
  const tbody = document.getElementById('tableBody');
  const totalTeams = DATA.table.length;
  const maxPl = Math.max(...DATA.table.map(t => t.pl), 0);
  const subtitle = document.querySelector('#view-table .subtitle');
  if (subtitle && maxPl > 0) subtitle.textContent = `After ${maxPl} matches played`;

  tbody.innerHTML = DATA.table.map(t => {
    const posClass = t.pos <= 1 ? 'top' : t.pos >= totalTeams ? 'bottom' : '';
    const gdClass = t.gd > 0 ? 'gd-positive' : t.gd < 0 ? 'gd-negative' : 'gd-zero';
    const gdStr = t.gd > 0 ? `+${t.gd}` : String(t.gd);
    const formHtml = (t.form || []).map(f =>
      `<span class="form-pill ${f}">${f}</span>`
    ).join('');

    return `<tr>
      <td class="stat-cell"><span class="pos-num ${posClass}">${t.pos}</span></td>
      <td><div class="club-cell">
        <div class="team-badge" style="background:${teamColor(t.club)}"></div>
        <span class="team-name team-link" data-team="${esc(t.club)}">${esc(t.club)}</span>
      </div></td>
      <td class="stat-cell">${t.pl}</td>
      <td class="stat-cell hide-mobile">${t.w}</td>
      <td class="stat-cell hide-mobile">${t.d}</td>
      <td class="stat-cell hide-mobile">${t.l}</td>
      <td class="stat-cell hide-mobile">${t.f}</td>
      <td class="stat-cell hide-mobile">${t.a}</td>
      <td class="stat-cell ${gdClass}">${gdStr}</td>
      <td class="pts-cell">${t.pts}</td>
      <td class="hide-mobile"><div class="form-pills">${formHtml}</div></td>
    </tr>`;
  }).join('');
}

function renderFixtures(week) {
  const matches = DATA.fixtures[week];
  const grid = document.getElementById('fixturesGrid');
  if (!matches || matches.length === 0) {
    grid.innerHTML = '<p style="color:var(--text-muted);padding:20px 0">No fixtures for this gameweek.</p>';
    return;
  }

  const sched = DATA.schedule[week];
  const isUpcoming = matches[0] && matches[0].upcoming;
  const dateHtml = sched ? `<div class="fixture-week-date">${formatDateRange(sched)}</div>` : '';

  grid.innerHTML = (isUpcoming ? dateHtml : '') + matches.map(m => {
    const played = m.hScore !== null && m.aScore !== null;
    const hWin = played && m.hScore > m.aScore;
    const aWin = played && m.aScore > m.hScore;
    const isLive = !!m.live;

    const hPlayers = (m.homePlayers || []);
    const aPlayers = (m.awayPlayers || []);
    const hasPlayers = hPlayers.length > 0 || aPlayers.length > 0;

    const hCup = (m.homeCupScorers || []);
    const aCup = (m.awayCupScorers || []);
    const hasCupScorers = hCup.length > 0 || aCup.length > 0;

    const scorerGoalText = (s) => s.goals > 1 ? ` (${s.goals})` : '';

    const csLive = Object.keys(DATA.clubStatus).length > 0;
    const fmtKoDate = (d) => {
      const dt = new Date(d + 'T00:00:00');
      const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
      return days[dt.getDay()];
    };
    const goalsCell = (p) => {
      if (!p) return '';
      if (p.goals > 0) return p.goals;
      if (played) return '<span class="zero-goals">0</span>';
      const pName = p.name.replace(/\s*\(.*?\)\s*$/, '');
      const lookup = DATA.clubLookup[pName];
      if (!lookup) return '';
      const cs = DATA.clubStatus[lookup.club];
      if (cs) {
        if (cs.status === 'finished') return '<span class="zero-goals">0</span>';
        if (cs.status === 'notstarted' || cs.status === 'not_started') return cs.kickoff ? `<span class="kickoff-time">${cs.kickoff}</span>` : '';
        if (cs.status === 'tomorrow') return cs.kickoff ? `<span class="kickoff-time">Tom ${cs.kickoff}</span>` : '<span class="kickoff-time">Tomorrow</span>';
        if (cs.status === '1st_half' || cs.status === '2nd_half' || cs.status === 'halftime') return '<span class="zero-goals">0</span>';
        return '';
      }
      const ko = DATA.kickoffs && DATA.kickoffs[lookup.club];
      if (ko === null) return '<span class="kickoff-time no-match">—</span>';
      if (ko && ko.date && ko.time) {
        const today = new Date().toISOString().split('T')[0];
        if (ko.date === today) return `<span class="kickoff-time">${ko.time}</span>`;
        return `<span class="kickoff-time">${fmtKoDate(ko.date)} ${ko.time}</span>`;
      }
      if (csLive) return '<span class="zero-goals">0</span>';
      return '';
    };

    const maxRows = Math.max(hPlayers.length, aPlayers.length);
    const playersHtml = hasPlayers ? `<div class="fixture-players">
      ${Array.from({ length: maxRows }, (_, i) => {
        const hp = hPlayers[i];
        const ap = aPlayers[i];
        const hClub = hp && DATA.clubLookup[hp.name] ? ` <span class="player-club">(${esc(DATA.clubLookup[hp.name].club)})</span>` : '';
        const aClub = ap && DATA.clubLookup[ap.name] ? ` <span class="player-club">(${esc(DATA.clubLookup[ap.name].club)})</span>` : '';
        return `<div class="player-row">
          <span class="player-cell home${hp && hp.goals > 0 ? ' scored' : ''}">${hp ? esc(hp.name) + hClub : ''}</span>
          <span class="goals-cell home">${goalsCell(hp)}</span>
          <span class="goals-cell away">${goalsCell(ap)}</span>
          <span class="player-cell away${ap && ap.goals > 0 ? ' scored' : ''}">${ap ? esc(ap.name) + aClub : ''}</span>
        </div>`;
      }).join('')}
    </div>` : '';

    const cupHtml = hasCupScorers ? `<div class="fixture-scorers cup-scorers">
      <div class="cup-label">Cup only</div>
      <div class="fixture-scorers-side home-scorers">${hCup.map(s =>
        `<span class="scorer cup-scorer">${esc(s.name)}${DATA.clubLookup[s.name] ? ' <span class="player-club">(' + esc(DATA.clubLookup[s.name].club) + ')</span>' : ''}${scorerGoalText(s)}</span>`
      ).join('')}</div>
      <div class="fixture-scorers-side away-scorers">${aCup.map(s =>
        `<span class="scorer cup-scorer">${esc(s.name)}${DATA.clubLookup[s.name] ? ' <span class="player-club">(' + esc(DATA.clubLookup[s.name].club) + ')</span>' : ''}${scorerGoalText(s)}</span>`
      ).join('')}</div>
    </div>` : '';

    const liveBadge = isLive ? '<span class="live-match-badge"><span class="live-dot"></span>LIVE</span>' : '';

    const h2hResults = getH2H(m.home, m.away).filter(r => r.week !== week);
    const h2hHtml = h2hResults.length > 0 ? `<div class="fixture-h2h">
      <div class="h2h-label">Previous meeting${h2hResults.length > 1 ? 's' : ''}</div>
      ${h2hResults.map(r => {
        const rHWin = r.hScore > r.aScore;
        const rAWin = r.aScore > r.hScore;
        return `<div class="h2h-row">
          <span class="h2h-week">GW ${r.week}</span>
          <span class="h2h-team${rHWin ? ' h2h-winner' : ''}">${esc(r.home)}</span>
          <span class="h2h-score">${r.hScore} – ${r.aScore}</span>
          <span class="h2h-team${rAWin ? ' h2h-winner' : ''}">${esc(r.away)}</span>
        </div>`;
      }).join('')}
    </div>` : '';

    return `<div class="fixture-card${isLive ? ' fixture-live' : ''}${m.upcoming ? ' fixture-upcoming' : ''}">
      ${liveBadge}
      <div class="fixture-team home">
        <div class="team-badge" style="background:${teamColor(m.home)}"></div>
        <span class="fixture-team-name team-link" data-team="${esc(m.home)}">${esc(m.home)}</span>
      </div>
      <div class="fixture-score">
        <span class="score-val ${hWin ? 'winner' : ''}">${played ? m.hScore : m.upcoming ? '' : '-'}</span>
        <span class="divider">${m.upcoming ? 'vs' : ':'}</span>
        <span class="score-val ${aWin ? 'winner' : ''}">${played ? m.aScore : m.upcoming ? '' : '-'}</span>
      </div>
      <div class="fixture-team away">
        <div class="team-badge" style="background:${teamColor(m.away)}"></div>
        <span class="fixture-team-name team-link" data-team="${esc(m.away)}">${esc(m.away)}</span>
      </div>
      ${playersHtml}
      ${cupHtml}
      ${h2hHtml}
    </div>`;
  }).join('');
}

function renderGwSelector() {
  const sel = document.getElementById('gwSelector');
  const weeks = Object.keys(DATA.fixtures).map(Number).sort((a, b) => a - b);
  if (weeks.length === 0) return;

  const liveWeek = currentGw;
  sel.innerHTML = `<select class="gw-select" id="gwSelect">` +
    weeks.map(w => {
      const isUpcoming = DATA.fixtures[w] && DATA.fixtures[w][0] && DATA.fixtures[w][0].upcoming;
      const allPlayed = DATA.fixtures[w] && DATA.fixtures[w].every(m => m.hScore !== null);
      let label;
      if (w === liveWeek && !allPlayed) {
        label = `\u25CF LIVE — GW ${w}`;
      } else if (isUpcoming) {
        label = `GW ${w} (upcoming)`;
      } else {
        label = `GW ${w}`;
      }
      return `<option value="${w}"${w === currentGw ? ' selected' : ''}>${label}</option>`;
    }).join('') + `</select>`;

  // Add live banner above dropdown for current gameweek
  const existingBanner = document.getElementById('liveGwBanner');
  if (existingBanner) existingBanner.remove();
  const gw = DATA.fixtures[liveWeek];
  const allDone = gw && gw.every(m => m.hScore !== null);
  if (!allDone) {
    const banner = document.createElement('div');
    banner.id = 'liveGwBanner';
    banner.className = 'live-gw-banner';
    banner.innerHTML = `<span class="live-dot"></span> Gameweek ${liveWeek} is live`;
    sel.parentNode.insertBefore(banner, sel);
  }

  document.getElementById('gwSelect').addEventListener('change', e => {
    currentGw = Number(e.target.value);
    renderFixtures(currentGw);
  });
}

function populateSquadTeamSelect() {
  const sel = document.getElementById('squadTeamSelect');
  if (DATA.squads.length === 0) return;
  sel.innerHTML = `<option value="all">All Teams</option>` +
    DATA.squads.map(s => `<option value="${esc(s.team)}">${esc(s.team)}</option>`).join('');
}

function renderSquads(filter = '', team = '') {
  const grid = document.getElementById('squadsGrid');
  if (DATA.squads.length === 0) return;
  const q = filter.toLowerCase().trim();
  const selectedTeam = team || document.getElementById('squadTeamSelect').value;

  let squads = selectedTeam === 'all' ? DATA.squads : DATA.squads.filter(s => s.team === selectedTeam);

  if (q) {
    squads = squads.filter(s =>
      s.team.toLowerCase().includes(q) ||
      s.players.some(p => p.name.toLowerCase().includes(q))
    );
  }

  grid.innerHTML = squads.map(s => {
    const matchingPlayers = q ? s.players.filter(p => p.name.toLowerCase().includes(q)) : [];
    const teamMatch = q && s.team.toLowerCase().includes(q);
    const hasMatch = !q || teamMatch || matchingPlayers.length > 0;

    const playersHtml = s.players.map((p, i) => {
      const isCup = p.pos ? p.pos > 5 : (p.round ? p.round > 5 : i >= 5);
      const label = isCup ? 'Cup' : (p.pos || p.round || i + 1);
      const hit = q && p.name.toLowerCase().includes(q);
      return `<div class="squad-player${isCup ? ' squad-cup-player' : ''}${hit ? ' squad-hit' : ''}">
        <span class="player-name">${esc(p.name)}</span>
        <span class="player-round${isCup ? ' cup-tag' : ''}">${label}</span>
      </div>`;
    }).join('');

    return `<div class="squad-card${q && !hasMatch ? ' squad-dimmed' : ''}">
      <div class="squad-card-header">
        <div class="squad-team-color" style="background:${teamColor(s.team)}"></div>
        <span class="squad-team-name team-link" data-team="${esc(s.team)}">${esc(s.team)}</span>
      </div>
      <div class="squad-players">${playersHtml}</div>
    </div>`;
  }).join('');
}

document.getElementById('squadSearch').addEventListener('input', e => {
  renderSquads(e.target.value);
});

document.getElementById('squadTeamSelect').addEventListener('change', () => {
  renderSquads(document.getElementById('squadSearch').value);
});

function renderVidiprinter(goals) {
  const container = document.getElementById('vidiprinter');
  const feed = document.getElementById('vpFeed');
  if (!goals || goals.length === 0) {
    container.style.display = 'none';
    return;
  }
  const sorted = [...goals].sort((a, b) => {
    if (a.detectedAt && b.detectedAt) return new Date(b.detectedAt) - new Date(a.detectedAt);
    return 0;
  });
  const rows = sorted.map(g => {
    const t = g.detectedAt ? new Date(g.detectedAt) : null;
    const timeStr = t ? t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
    const tag = g.isLeague ? '<span class="vp-league">L</span>' : '<span class="vp-cup">C</span>';
    return `<div class="vp-row">
      <span class="vp-time">${timeStr}</span>
      <span class="vp-badge" style="background:${teamColor(g.rffTeam)}"></span>
      <span class="vp-scorer">${esc(g.player)} ${g.minute}'</span>
      <span class="vp-match">${esc(g.match || '')}</span>
      <span class="vp-team">${esc(g.rffTeam)}${tag}</span>
    </div>`;
  }).join('');
  feed.innerHTML = rows;
  container.style.display = 'block';
}

function renderCup() {
  const bracket = document.getElementById('cupBracket');
  const cup = DATA.cup;
  if (!cup || !cup.teams) return;

  const alive = cup.teams.filter(t => t.eliminatedWeek === null);
  const eliminated = cup.teams.filter(t => t.eliminatedWeek !== null);

  const statsHtml = `<div class="cup-stats">
    <div class="cup-stat-card cup-stat-alive">
      <div class="cup-stat-num">${alive.length}</div>
      <div class="cup-stat-label">Still Standing</div>
    </div>
    <div class="cup-stat-card cup-stat-eliminated">
      <div class="cup-stat-num">${eliminated.length}</div>
      <div class="cup-stat-label">Eliminated</div>
    </div>
    <div class="cup-stat-card">
      <div class="cup-stat-num">${cup.totalWeeks}</div>
      <div class="cup-stat-label">Weeks Played</div>
    </div>
  </div>`;

  const weekHeaders = Array.from({ length: cup.totalWeeks }, (_, i) =>
    `<th class="cup-wk-header">${i + 1}</th>`
  ).join('');

  const teamRows = cup.teams.map(t => {
    const isAlive = t.eliminatedWeek === null;
    const cells = Array.from({ length: cup.totalWeeks }, (_, i) => {
      const wk = i + 1;
      if (isAlive) {
        return `<td class="cup-cell cup-cell-alive"></td>`;
      }
      if (wk < t.eliminatedWeek) {
        return `<td class="cup-cell cup-cell-alive"></td>`;
      }
      if (wk === t.eliminatedWeek) {
        return `<td class="cup-cell cup-cell-eliminated"></td>`;
      }
      return `<td class="cup-cell cup-cell-out"></td>`;
    }).join('');

    const statusHtml = isAlive
      ? `<span class="cup-status cup-status-alive">ALIVE</span>`
      : `<span class="cup-status cup-status-elim">OUT WK ${t.eliminatedWeek}</span>`;

    return `<tr class="${isAlive ? 'cup-row-alive' : 'cup-row-elim'}">
      <td class="cup-team-cell">
        <div class="cup-team-info">
          <div class="team-badge" style="background:${teamColor(t.name)}"></div>
          <span class="cup-team-name team-link" data-team="${esc(t.name)}">${esc(t.name)}</span>
        </div>
      </td>
      ${cells}
      <td class="cup-status-cell">${statusHtml}</td>
    </tr>`;
  }).join('');

  const lastWeeks = Math.min(3, cup.totalWeeks);
  const startWk = cup.totalWeeks - lastWeeks + 1;
  const mobileCards = cup.teams.map(t => {
    const isAlive = t.eliminatedWeek === null;
    const dots = Array.from({ length: lastWeeks }, (_, i) => {
      const wk = startWk + i;
      if (isAlive) return `<span class="cup-dot cup-dot-alive" title="Wk ${wk}"></span>`;
      if (wk < t.eliminatedWeek) return `<span class="cup-dot cup-dot-alive" title="Wk ${wk}"></span>`;
      if (wk === t.eliminatedWeek) return `<span class="cup-dot cup-dot-elim" title="Wk ${wk}"></span>`;
      return `<span class="cup-dot cup-dot-out" title="Wk ${wk}"></span>`;
    }).join('');
    const statusHtml = isAlive
      ? `<span class="cup-status cup-status-alive">ALIVE</span>`
      : `<span class="cup-status cup-status-elim">OUT WK ${t.eliminatedWeek}</span>`;
    return `<div class="cup-card ${isAlive ? '' : 'cup-card-elim'}">
      <div class="cup-card-left">
        <div class="cup-team-info">
          <div class="team-badge" style="background:${teamColor(t.name)}"></div>
          <span class="cup-team-name team-link" data-team="${esc(t.name)}">${esc(t.name)}</span>
        </div>
        <div class="cup-card-dots">${dots}</div>
      </div>
      ${statusHtml}
    </div>`;
  }).join('');
  const mobileLabel = `Wks ${startWk}–${cup.totalWeeks}`;

  bracket.innerHTML = `${statsHtml}
    <div class="cup-tracker cup-tracker-desktop">
      <table class="cup-table">
        <thead><tr>
          <th class="cup-team-header">Team</th>
          ${weekHeaders}
          <th class="cup-status-header">Status</th>
        </tr></thead>
        <tbody>${teamRows}</tbody>
      </table>
    </div>
    <div class="cup-mobile-list">
      <div class="cup-mobile-label">${mobileLabel}</div>
      ${mobileCards}
    </div>`;
}

function renderScorers() {
  const container = document.getElementById('scorersGrid');
  if (DATA.players.length === 0) return;

  const maxGoalsInWeek = Math.max(1, ...DATA.players.flatMap(p => p.weeklyGoals || []));

  const rows = DATA.players.map((p, i) => {
    const wg = p.weeklyGoals || [];
    const barsHtml = wg.map((g, wi) => {
      const h = g > 0 ? Math.max(4, Math.round((g / maxGoalsInWeek) * 28)) : 0;
      const title = `GW ${wi + 1}: ${g} goal${g !== 1 ? 's' : ''}`;
      return `<div class="spark-bar-slot" title="${title}">
        ${g > 0 ? `<div class="spark-bar" style="height:${h}px"><span class="spark-val">${g}</span></div>` : ''}
      </div>`;
    }).join('');

    const clubMatch = p.name.match(/\(([^)]+)\)$/);
    const club = clubMatch ? clubMatch[1] : (DATA.clubLookup[p.name]?.club || '');
    const bestWeek = wg.length > 0 ? Math.max(...wg) : 0;
    const weeksScored = wg.filter(g => g > 0).length;

    return `<tr class="scorer-row" data-idx="${i}">
      <td class="stat-cell"><span class="pos-num ${i < 3 ? 'top' : ''}">${i + 1}</span></td>
      <td><div class="club-cell">
        <div class="team-badge" style="background:${teamColor(p.team)}"></div>
        <span class="team-name">${esc(p.name)}</span>
        <span class="scorer-expand-hint">&#9662;</span>
      </div></td>
      <td class="stat-cell hide-mobile"><span class="scorer-team-name">${esc(p.team)}</span></td>
      <td class="pts-cell">${p.total}</td>
      <td class="spark-cell"><div class="spark-chart">${barsHtml}</div></td>
    </tr>
    <tr class="scorer-detail" id="scorer-detail-${i}">
      <td colspan="5">
        <div class="scorer-detail-inner">
          <div class="scorer-detail-stats">
            ${club ? `<span class="sd-pill"><span class="sd-label">Club</span> ${esc(club)}</span>` : ''}
            <span class="sd-pill"><span class="sd-label">Team</span> ${esc(p.team)}</span>
            <span class="sd-pill"><span class="sd-label">Goals</span> ${p.total}</span>
            <span class="sd-pill"><span class="sd-label">Best GW</span> ${bestWeek}</span>
            <span class="sd-pill"><span class="sd-label">Scored in</span> ${weeksScored}/${wg.length} wks</span>
          </div>
          <div class="scorer-detail-chart">
            <div class="scorer-detail-chart-label">Week by Week</div>
            <div class="spark-chart spark-chart-mobile">${barsHtml}</div>
          </div>
        </div>
      </td>
    </tr>`;
  }).join('');

  container.innerHTML = `<div class="table-wrapper">
    <table class="league-table scorers-table">
      <thead><tr>
        <th class="col-pos">#</th>
        <th>Player</th>
        <th class="hide-mobile">Fantasy Team</th>
        <th class="col-pts">Goals</th>
        <th class="spark-header">Week by Week</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;

  container.querySelectorAll('.scorer-row').forEach(row => {
    row.addEventListener('click', () => {
      if (window.innerWidth > 768) return;
      const idx = row.dataset.idx;
      const detail = document.getElementById('scorer-detail-' + idx);
      const isOpen = detail.classList.contains('open');
      container.querySelectorAll('.scorer-detail.open').forEach(d => d.classList.remove('open'));
      container.querySelectorAll('.scorer-row.expanded').forEach(r => r.classList.remove('expanded'));
      if (!isOpen) {
        detail.classList.add('open');
        row.classList.add('expanded');
      }
    });
  });
}

function renderGazette() {
  const list = document.getElementById('gazetteList');
  if (DATA.gazette.length === 0) return;

  list.innerHTML = DATA.gazette.slice().reverse().map(g =>
    `<a class="gazette-item" href="${esc(g.url)}" target="_blank" rel="noopener">
      <div class="gazette-info">
        <div class="gazette-week-num">${g.week}</div>
        <span class="gazette-title">${esc(g.title)}</span>
      </div>
      <span class="gazette-arrow">&rarr;</span>
    </a>`
  ).join('');
}

// ── Team Overlay ─────────────────────────────────
function renderTeamOverlay(teamName) {
  const stats = buildTeamStats(teamName);
  const t = stats.tableRow;
  const overlay = document.getElementById('teamOverlay');

  const posOrdinal = (n) => {
    const s = ['th','st','nd','rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };

  const formHtml = t ? (t.form || []).map(f =>
    `<span class="form-pill ${f}">${f}</span>`
  ).join('') : '';

  const statsHtml = t ? `<div class="to-stats-grid">
    <div class="to-stat"><div class="to-stat-num">${t.pl}</div><div class="to-stat-label">Played</div></div>
    <div class="to-stat"><div class="to-stat-num to-win">${t.w}</div><div class="to-stat-label">Won</div></div>
    <div class="to-stat"><div class="to-stat-num to-draw">${t.d}</div><div class="to-stat-label">Drawn</div></div>
    <div class="to-stat"><div class="to-stat-num to-loss">${t.l}</div><div class="to-stat-label">Lost</div></div>
    <div class="to-stat"><div class="to-stat-num">${t.f}</div><div class="to-stat-label">Scored</div></div>
    <div class="to-stat"><div class="to-stat-num">${t.a}</div><div class="to-stat-label">Conceded</div></div>
  </div>` : '';

  const squadHtml = stats.squad ? `<div class="to-section">
    <h3 class="to-section-title">Current Squad</h3>
    <div class="to-squad-list">
      ${stats.squad.players.map((p, i) => {
        const isCup = p.pos ? p.pos > 5 : (p.round ? p.round > 5 : i >= 5);
        const goals = stats.topScorers.find(s => s.name === p.name);
        return `<div class="to-squad-player${isCup ? ' to-cup-player' : ''}">
          <span>${esc(p.name)}</span>
          <span class="to-squad-meta">${goals ? goals.goals + ' goal' + (goals.goals !== 1 ? 's' : '') : ''}${isCup ? ' · Cup' : ''}</span>
        </div>`;
      }).join('')}
    </div>
  </div>` : '';

  const scorersHtml = stats.topScorers.length > 0 ? `<div class="to-section">
    <h3 class="to-section-title">Top Scorers</h3>
    <div class="to-scorers-list">
      ${stats.topScorers.slice(0, 8).map((s, i) =>
        `<div class="to-scorer-row">
          <span class="to-scorer-pos">${i + 1}</span>
          <span class="to-scorer-name">${esc(s.name)}</span>
          <span class="to-scorer-goals">${s.goals}</span>
        </div>`
      ).join('')}
    </div>
  </div>` : '';

  const highlightsHtml = `<div class="to-section">
    <h3 class="to-section-title">Highlights</h3>
    <div class="to-highlights">
      ${stats.bestWeek.goals > 0 ? `<div class="to-highlight"><span class="to-hl-label">Best gameweek</span><span class="to-hl-val">GW ${stats.bestWeek.week} — ${stats.bestWeek.goals} goal${stats.bestWeek.goals !== 1 ? 's' : ''}</span></div>` : ''}
      ${stats.biggestWin ? `<div class="to-highlight"><span class="to-hl-label">Biggest win</span><span class="to-hl-val">${stats.biggestWin.goalsFor}–${stats.biggestWin.goalsAgainst} vs ${esc(stats.biggestWin.opponent)} (GW ${stats.biggestWin.week})</span></div>` : ''}
      <div class="to-highlight"><span class="to-hl-label">Clean sheets</span><span class="to-hl-val">${stats.cleanSheets}</span></div>
      ${t ? `<div class="to-highlight"><span class="to-hl-label">Goals per week</span><span class="to-hl-val">${(t.f / Math.max(t.pl, 1)).toFixed(1)}</span></div>` : ''}
    </div>
  </div>`;

  const resultsHtml = stats.results.length > 0 ? `<div class="to-section">
    <h3 class="to-section-title">Results</h3>
    <div class="to-results-list">
      ${stats.results.map(r => {
        const won = r.goalsFor > r.goalsAgainst;
        const drawn = r.goalsFor === r.goalsAgainst;
        const cls = won ? 'W' : drawn ? 'D' : 'L';
        return `<div class="to-result-row">
          <span class="to-result-week">GW ${r.week}</span>
          <span class="to-result-opp">${r.home ? 'vs' : '@'} ${esc(r.opponent)}</span>
          <span class="to-result-score">${r.goalsFor}–${r.goalsAgainst}</span>
          <span class="form-pill ${cls}">${cls}</span>
        </div>`;
      }).join('')}
    </div>
  </div>` : '';

  overlay.innerHTML = `<div class="to-content">
    <button class="to-close" id="toClose">&times;</button>
    <div class="to-header">
      <div class="to-header-badge" style="background:${teamColor(teamName)}"></div>
      <div class="to-header-info">
        <h2 class="to-header-name">${esc(teamName)}</h2>
        ${t ? `<span class="to-header-pos">${posOrdinal(t.pos)} — ${t.pts} pts</span>` : ''}
      </div>
    </div>
    ${formHtml ? `<div class="to-form"><div class="form-pills">${formHtml}</div></div>` : ''}
    ${statsHtml}
    ${highlightsHtml}
    ${squadHtml}
    ${scorersHtml}
    ${resultsHtml}
  </div>`;

  overlay.classList.add('active');
  document.getElementById('toClose').addEventListener('click', () => overlay.classList.remove('active'));
}

// ── Helpers ───────────────────────────────────────
function esc(str) {
  const el = document.createElement('span');
  el.textContent = str;
  return el.innerHTML;
}

// ── Navigation ────────────────────────────────────
function switchView(viewName) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  document.getElementById(`view-${viewName}`).classList.add('active');
  document.querySelector(`[data-view="${viewName}"]`).classList.add('active');
}

document.getElementById('burgerBtn').addEventListener('click', () => {
  document.getElementById('mainNav').classList.toggle('open');
});

document.getElementById('mainNav').addEventListener('click', e => {
  const btn = e.target.closest('.nav-btn');
  if (!btn) return;
  switchView(btn.dataset.view);
  document.getElementById('mainNav').classList.remove('open');
});

document.getElementById('content').addEventListener('click', e => {
  const link = e.target.closest('[data-team]');
  if (!link) return;
  renderTeamOverlay(link.dataset.team);
});

document.getElementById('teamOverlay').addEventListener('click', e => {
  if (e.target === e.currentTarget) e.currentTarget.classList.remove('active');
});

// ── Push Notifications ───────────────────────────
function getTeamList() {
  if (DATA.table && DATA.table.length > 0) return DATA.table.map(t => t.club);
  return Object.keys(TEAM_COLORS);
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

function getSubscribedTeam() {
  return localStorage.getItem('rff-notify-team');
}

function setSubscribedTeam(team) {
  if (team) localStorage.setItem('rff-notify-team', team);
  else localStorage.removeItem('rff-notify-team');
}

function updateNotifyBtn() {
  const btn = document.getElementById('notifyBtn');
  const team = getSubscribedTeam();
  btn.classList.toggle('subscribed', !!team);
  btn.title = team ? `Notifications: ${team}` : 'Goal notifications';
}

async function subscribeToPush(team) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    alert('Push notifications are not supported in this browser. On iPhone, add this site to your Home Screen first.');
    return false;
  }
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      alert('Notification permission was denied. Please allow notifications in your browser settings.');
      return false;
    }
    let reg;
    try {
      reg = await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
    } catch (e) {
      alert('Service worker registration failed: ' + e.message);
      return false;
    }
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }
    if (PUSH_API) {
      const resp = await fetch(PUSH_API + '/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ team, subscription: sub.toJSON() }),
      });
      if (!resp.ok) {
        alert('Failed to register with server. Please try again.');
        return false;
      }
    }
    setSubscribedTeam(team);
    updateNotifyBtn();
    return true;
  } catch (e) {
    alert('Subscription failed: ' + e.message);
    return false;
  }
}

async function unsubscribeFromPush() {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    if (PUSH_API) {
      await fetch(PUSH_API + '/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => {});
    }
    await sub.unsubscribe();
  }
  setSubscribedTeam(null);
  updateNotifyBtn();
}

function openNotifDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('rff-notifications', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('history')) {
        db.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getNotificationHistory(limit = 5) {
  try {
    const db = await openNotifDB();
    const tx = db.transaction('history', 'readonly');
    const store = tx.objectStore('history');
    const all = await new Promise(r => { const req = store.getAll(); req.onsuccess = () => r(req.result); });
    db.close();
    return all.sort((a, b) => b.timestamp - a.timestamp).slice(0, limit);
  } catch (e) { return []; }
}

function timeAgo(ts) {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function renderNotifyModal() {
  const content = document.getElementById('notifyContent');
  const current = getSubscribedTeam();

  if (current) {
    content.innerHTML = `
      <div class="notify-status">
        <div class="team-badge" style="background:${teamColor(current)}"></div>
        <span>Subscribed to <strong>${esc(current)}</strong></span>
      </div>
      <button class="notify-unsub-btn" id="notifyUnsub">Unsubscribe</button>
      <div class="notif-history" id="notifHistory"><p class="notify-hint">Loading notifications…</p></div>
      <p class="notify-hint">Or pick a different team:</p>
      <div class="notify-teams" id="notifyTeams"></div>`;
  } else {
    content.innerHTML = `
      <div class="notif-history" id="notifHistory"><p class="notify-hint">Loading notifications…</p></div>
      <p class="notify-hint">Pick your team:</p>
      <div class="notify-teams" id="notifyTeams"></div>`;
  }

  getNotificationHistory(5).then(notifs => {
    const el = document.getElementById('notifHistory');
    if (!el) return;
    if (notifs.length === 0) {
      el.innerHTML = '<p class="notify-hint">No notifications yet.</p>';
    } else {
      el.innerHTML = `<h4 class="notif-history-title">Recent Notifications</h4>` +
        notifs.map(n => `<div class="notif-history-item">
          <div class="notif-history-body">${esc(n.body)}</div>
          <div class="notif-history-time">${timeAgo(n.timestamp)}</div>
        </div>`).join('');
    }
  });

  const grid = document.getElementById('notifyTeams');
  const teams = getTeamList();
  grid.innerHTML = teams.map(t =>
    `<button class="notify-team-btn${t === current ? ' active' : ''}" data-team="${esc(t)}">
      <div class="team-badge" style="background:${teamColor(t)}"></div>
      <span>${esc(t)}</span>
    </button>`
  ).join('');

  grid.addEventListener('click', async (e) => {
    const btn = e.target.closest('.notify-team-btn');
    if (!btn) return;
    const team = btn.dataset.team;
    btn.textContent = 'Subscribing...';
    const ok = await subscribeToPush(team);
    if (ok) {
      document.getElementById('notifyModal').classList.remove('active');
    }
    renderNotifyModal();
  });

  const unsub = document.getElementById('notifyUnsub');
  if (unsub) {
    unsub.addEventListener('click', async () => {
      await unsubscribeFromPush();
      renderNotifyModal();
    });
  }
}

document.getElementById('notifyBtn').addEventListener('click', () => {
  renderNotifyModal();
  document.getElementById('notifyModal').classList.add('active');
});

document.getElementById('notifyClose').addEventListener('click', () => {
  document.getElementById('notifyModal').classList.remove('active');
});

document.getElementById('notifyModal').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) {
    document.getElementById('notifyModal').classList.remove('active');
  }
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then(regs => {
    regs.forEach(r => r.update());
  });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
updateNotifyBtn();

// ── Welcome Banner ───────────────────────────────
let deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  const installBtn = document.getElementById('welcomeInstall');
  if (installBtn) installBtn.style.display = '';
});

(function initWelcomeBanner() {
  const banner = document.getElementById('welcomeBanner');
  if (!banner) return;

  const dismissed = localStorage.getItem('rff-welcome-dismissed');
  const subscribed = getSubscribedTeam();
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches;

  if (dismissed || (subscribed && isStandalone)) return;

  banner.style.display = '';

  document.getElementById('welcomeNotify').addEventListener('click', () => {
    renderNotifyModal();
    document.getElementById('notifyModal').classList.add('active');
  });

  document.getElementById('welcomeInstall').addEventListener('click', () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      deferredInstallPrompt.userChoice.then(() => { deferredInstallPrompt = null; });
    } else {
      const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
      if (isIOS) {
        alert('Tap the Share button (↑) at the bottom of Safari, then tap "Add to Home Screen".');
      } else {
        alert('Open this site in Chrome or Edge, tap the menu (⋮), then tap "Add to Home Screen" or "Install App".');
      }
    }
  });

  document.getElementById('welcomeDismiss').addEventListener('click', () => {
    banner.style.display = 'none';
    localStorage.setItem('rff-welcome-dismissed', '1');
  });
})();

// ── Init ──────────────────────────────────────────
fetchAllData();
