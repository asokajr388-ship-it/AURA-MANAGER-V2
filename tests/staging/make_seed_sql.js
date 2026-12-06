// Membuat SQL seed SINTETIS (bukan data Production) untuk project STAGING: 24 member, 3 event lama selesai (60 match, penuh) + 1 event berjalan, 6 lapangan.
// Pakai: node tests/staging/make_seed_sql.js > seed_staging.sql   lalu jalankan di SQL editor project STAGING. Menimpa isi baris state id=1 dan mengosongkan arsip/skor.
const fx = require('../browser/fixture').build({ nPlayers: 24, oldEvents: 3, matchesPerOld: 60, curMatches: 0, courts: 6 });
const q = s => "'" + JSON.stringify(s).replace(/'/g, "''") + "'";
console.log(`-- SEED SINTETIS STAGING. JANGAN dijalankan di Production.
begin;
delete from public.sm_court_score;
delete from public.sm_event_archive;
update public.sm_write_lock set holder = null, expires_at = 'epoch';
update public.sport_manager_state set players = ${q(fx.players)}::json, matches_history = '[]', active_matches = '[]', finance_transactions = '[]',
  finance_settings = '{"payPerPlay":0}', rr_teams = '[]', rr_matches = '[]', rr_bracket = '[]', rr_phase = 'setup',
  rr_settings = ${q({ totalCourts: fx.courts, teamSize: 2, __eventRegistry: { activeEventId: fx.activeEventId, events: fx.events, picAssignments: { hostwasitIds: [] } } })}::json,
  updated_at = now() where id = 1;
commit;`);
