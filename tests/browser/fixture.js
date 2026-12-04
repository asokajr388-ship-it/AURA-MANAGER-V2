// Data uji realistis untuk DB uji lokal (bukan Production): 16 member, K event selesai (penuh, belum diarsipkan) + 1 event berjalan.
const mkPlayers = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + (i + 1), name: 'Pemain ' + String.fromCharCode(65 + (i % 26)) + (i >= 26 ? i : ''), gender: i % 2 ? 'F' : 'M', level: [1, 2, 3, 4][i % 4], status: 'active', deposit: 0, birthDate: '1995-01-01',
  stats: { played: 0, wins: 0, points: 0, out: 0, fault: 0, errors: 0 }, careerStats: { played: 0, wins: 0, points: 0, out: 0, fault: 0, errors: 0 }, lastPartners: [], lastOpponents: [] }));
function build({ nPlayers = 16, oldEvents = 4, matchesPerOld = 12, curMatches = 5, courts = 2 } = {}) {
  const players = mkPlayers(nPlayers); const att = {}; players.forEach(p => att[p.id] = true);
  let seq = 0;
  const hist = (evId, n, base) => Array.from({ length: n }, (_, k) => { const a = [0, 1].map(j => players[(k * 2 + j) % nPlayers]), b = [2, 3].map(j => players[(k * 2 + j) % nPlayers]); const sa = 21, sb = (k * 3) % 19;
    const tm = ps => ps.map((p, j) => ({ ...p, matchPoints: 5 + j + (k % 4), matchOuts: k % 3, matchFaults: (k + j) % 2 }));
    return { id: 'h' + evId + '_' + (seq++), round: 1 + (k % 4), courtName: 'Lapangan ' + (1 + (k % courts)), scoreA: sa, scoreB: sb, time: 600 + k * 7, finishedAt: new Date(base + k * 600000).toISOString(), teamA: tm(a), teamB: tm(b) }; });
  const mkEv = (i, n, status) => { const id = 'evt-' + i, base = Date.UTC(2026, 0, 1 + i * 7, 10); return { id, name: 'Latihan Minggu ' + (i + 1), date: new Date(base).toISOString().slice(0, 10), mode: 'match', status, attendance: att, createdAt: new Date(base).toISOString(), updatedAt: new Date(base + 3600e3 * 3).toISOString(),
    snapshot: { playerStats: Object.fromEntries(players.map(p => [p.id, { played: 0, wins: 0, points: 0, out: 0, fault: 0, errors: 0 }])), rotation: Object.fromEntries(players.map(p => [p.id, { lastPartners: [], lastOpponents: [] }])), attendance: att, roundMixPreview: [], activeMatches: [], rrTeams: [], rrMatches: [], rrSettings: { totalCourts: courts, teamSize: 2 }, rrPhase: 'setup', rrBracket: [], matchesHistory: hist(id, n, base) } }; };
  const events = []; for (let i = 0; i < oldEvents; i++) events.push(mkEv(i, matchesPerOld, 'finished'));
  const cur = mkEv(oldEvents, curMatches, 'ongoing'); cur.name = 'Sesi Aktif'; cur.updatedAt = new Date(Date.UTC(2026, 5, 1)).toISOString(); events.push(cur);
  return { players, events, activeEventId: cur.id, courts };
}
async function seed(pg, fx) {
  await pg.query('delete from sm_court_score; delete from sport_manager_state_history; delete from sm_event_archive; update sm_write_lock set holder=null,expires_at=\'epoch\'');
  await pg.query(`update sport_manager_state set players=$1::jsonb,matches_history='[]',active_matches='[]',finance_transactions='[]',finance_settings='{"payPerPlay":0}',rr_teams='[]',rr_matches='[]',rr_bracket='[]',rr_phase='setup',
    rr_settings=$2::jsonb, updated_at=now() where id=1`, [JSON.stringify(fx.players), JSON.stringify({ totalCourts: fx.courts, teamSize: 2, __eventRegistry: { activeEventId: fx.activeEventId, events: fx.events, picAssignments: { hostwasitIds: [] } } })]);
}
module.exports = { build, seed };
