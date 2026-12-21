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

// ── Data store ────────────────────────────────────
let DATA = { table: [], fixtures: {}, squads: [], cup: [], gazette: [], players: [] };
let currentGw = 1;
let teamSet = new Set();
let liveRefreshTimer = null;

// ── Live scoring overlay ─────────────────────────
async function fetchLiveData() {
  try {
    const resp = await fetch('live.json?t=' + Date.now());
    if (!resp.ok) return null;
    const data = await resp.json();
    const age = Date.now() - new Date(data.updated).getTime();
    if (age > 2 * 60 * 60 * 1000) return null;
    return data;
  } catch {
    return null;
  }
}

function applyLiveData(live) {
  if (!live || !live.matches) return false;
  DATA.fixtures[live.gameweek] = live.matches;
  currentGw = live.gameweek;
  renderGwSelector();
  renderFixtures(currentGw);
  const statusEl = document.querySelector('.gameweek-label');
  if (statusEl) {
    statusEl.innerHTML = '<span class="live-badge"><span class="live-dot"></span>LIVE</span> Gameweek ' + live.gameweek;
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
  totalWeeks: 18,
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

  const [squadsResult, gazetteResult, playerListResult, ...weekResults] = await Promise.all([
    fetchSheet('Draft Squads').catch(() => null),
    fetchSheet('RFF Gazette').catch(() => null),
    fetchSheet('Master Player List').catch(() => null),
    ...weekPromises,
  ]);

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
  currentGw = latestPlayedWeek || 1;
  renderGwSelector();
  renderFixtures(currentGw);

  // Parse squads — prefer latest week (has current transfers) over Draft Squads
  if (latestWeekData) {
    DATA.squads = parseSquadsFromWeek(latestWeekData, expandedTeamSet);
    renderSquads();
  } else if (squadsResult) {
    DATA.squads = parseSquads(squadsResult);
    renderSquads();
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
      const wg = weekGoals[key];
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

  // Check for live scoring overlay
  const live = await fetchLiveData();
  if (live) {
    applyLiveData(live);
    startLivePolling();
  }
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
        <span class="team-name">${esc(t.club)}</span>
      </div></td>
      <td class="stat-cell">${t.pl}</td>
      <td class="stat-cell">${t.w}</td>
      <td class="stat-cell">${t.d}</td>
      <td class="stat-cell">${t.l}</td>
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

  grid.innerHTML = matches.map(m => {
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

    const maxRows = Math.max(hPlayers.length, aPlayers.length);
    const playersHtml = hasPlayers && played ? `<div class="fixture-players">
      ${Array.from({ length: maxRows }, (_, i) => {
        const hp = hPlayers[i];
        const ap = aPlayers[i];
        return `<div class="player-row">
          <span class="player-cell home${hp && hp.goals > 0 ? ' scored' : ''}">${hp ? esc(hp.name) : ''}</span>
          <span class="goals-cell home">${hp ? hp.goals : ''}</span>
          <span class="goals-cell away">${ap ? ap.goals : ''}</span>
          <span class="player-cell away${ap && ap.goals > 0 ? ' scored' : ''}">${ap ? esc(ap.name) : ''}</span>
        </div>`;
      }).join('')}
    </div>` : '';

    const cupHtml = hasCupScorers ? `<div class="fixture-scorers cup-scorers">
      <div class="cup-label">Cup only</div>
      <div class="fixture-scorers-side home-scorers">${hCup.map(s =>
        `<span class="scorer cup-scorer">${esc(s.name)}${scorerGoalText(s)}</span>`
      ).join('')}</div>
      <div class="fixture-scorers-side away-scorers">${aCup.map(s =>
        `<span class="scorer cup-scorer">${esc(s.name)}${scorerGoalText(s)}</span>`
      ).join('')}</div>
    </div>` : '';

    const liveBadge = isLive ? '<span class="live-match-badge"><span class="live-dot"></span>LIVE</span>' : '';

    return `<div class="fixture-card${isLive ? ' fixture-live' : ''}">
      ${liveBadge}
      <div class="fixture-team home">
        <div class="team-badge" style="background:${teamColor(m.home)}"></div>
        <span class="fixture-team-name">${esc(m.home)}</span>
      </div>
      <div class="fixture-score">
        <span class="score-val ${hWin ? 'winner' : ''}">${played ? m.hScore : '-'}</span>
        <span class="divider">:</span>
        <span class="score-val ${aWin ? 'winner' : ''}">${played ? m.aScore : '-'}</span>
      </div>
      <div class="fixture-team away">
        <div class="team-badge" style="background:${teamColor(m.away)}"></div>
        <span class="fixture-team-name">${esc(m.away)}</span>
      </div>
      ${playersHtml}
      ${cupHtml}
    </div>`;
  }).join('');
}

function renderGwSelector() {
  const sel = document.getElementById('gwSelector');
  const weeks = Object.keys(DATA.fixtures).map(Number).sort((a, b) => a - b);
  if (weeks.length === 0) return;

  sel.innerHTML = weeks.map(w =>
    `<button class="gw-btn${w === currentGw ? ' active' : ''}" data-gw="${w}">GW ${w}</button>`
  ).join('');

  sel.querySelectorAll('.gw-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      currentGw = Number(btn.dataset.gw);
      sel.querySelectorAll('.gw-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderFixtures(currentGw);
    });
  });
}

function renderSquads() {
  const grid = document.getElementById('squadsGrid');
  if (DATA.squads.length === 0) return;

  grid.innerHTML = DATA.squads.map(s => {
    const playersHtml = s.players.map((p, i) => {
      const isCup = p.pos ? p.pos > 5 : (p.round ? p.round > 5 : i >= 5);
      const label = isCup ? 'Cup' : (p.pos || p.round || i + 1);
      return `<div class="squad-player${isCup ? ' squad-cup-player' : ''}">
        <span class="player-name">${esc(p.name)}</span>
        <span class="player-round${isCup ? ' cup-tag' : ''}">${label}</span>
      </div>`;
    }).join('');

    return `<div class="squad-card">
      <div class="squad-card-header">
        <div class="squad-team-color" style="background:${teamColor(s.team)}"></div>
        <span class="squad-team-name">${esc(s.team)}</span>
      </div>
      <div class="squad-players">${playersHtml}</div>
    </div>`;
  }).join('');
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
          <span class="cup-team-name">${esc(t.name)}</span>
        </div>
      </td>
      ${cells}
      <td class="cup-status-cell">${statusHtml}</td>
    </tr>`;
  }).join('');

  bracket.innerHTML = `${statsHtml}
    <div class="cup-tracker">
      <table class="cup-table">
        <thead><tr>
          <th class="cup-team-header">Team</th>
          ${weekHeaders}
          <th class="cup-status-header">Status</th>
        </tr></thead>
        <tbody>${teamRows}</tbody>
      </table>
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

    return `<tr>
      <td class="stat-cell"><span class="pos-num ${i < 3 ? 'top' : ''}">${i + 1}</span></td>
      <td><div class="club-cell">
        <div class="team-badge" style="background:${teamColor(p.team)}"></div>
        <span class="team-name">${esc(p.name)}</span>
      </div></td>
      <td class="stat-cell hide-mobile"><span class="scorer-team-name">${esc(p.team)}</span></td>
      <td class="pts-cell">${p.total}</td>
      <td class="spark-cell"><div class="spark-chart">${barsHtml}</div></td>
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

document.getElementById('mainNav').addEventListener('click', e => {
  const btn = e.target.closest('.nav-btn');
  if (!btn) return;
  switchView(btn.dataset.view);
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
      <p class="notify-hint">Or pick a different team:</p>
      <div class="notify-teams" id="notifyTeams"></div>`;
  } else {
    content.innerHTML = `
      <p class="notify-hint">Pick your team:</p>
      <div class="notify-teams" id="notifyTeams"></div>`;
  }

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
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
updateNotifyBtn();

// ── Init ──────────────────────────────────────────
fetchAllData();
