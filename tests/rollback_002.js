// Uji rollback 002 pada DB uji lokal (BUKAN Production). Menjalankan migrations/002_event_archive.sql lalu 002_rollback.sql.
const { Client } = require('/home/claude/v2-remote/tests/node_modules/pg');
const { execSync } = require('child_process'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const DB = process.env.DB || 'rb002';
const sh = c => execSync(c, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const results = []; const chk = (n, ok, d) => { results.push({ n, ok, d }); console.log((ok ? 'LULUS ' : 'GAGAL ') + n + (d ? '  [' + d + ']' : '')); };
const cl = async () => { const c = new Client({ host: '/tmp/pgtest', port: 55432, user: 'postgres', database: DB }); await c.connect(); return c; };
const slim = e => ({ ...e, archived: true, attendance: undefined, snapshot: { matchesHistory: e.snapshot.matchesHistory.map(m => ({ id: m.id, scoreA: m.scoreA, scoreB: m.scoreB, teamA: m.teamA.map(x => ({ id: x.id })), teamB: m.teamB.map(x => ({ id: x.id })) })), activeMatches: [], rrSettings: { totalCourts: 2, teamSize: 2 } } });
const mkEv = (id, n) => ({ id, name: id, mode: 'match', status: 'finished', attendance: { p1: true, p2: false }, updatedAt: '2026-01-01', snapshot: { playerStats: { p1: { played: n } }, rotation: {}, matchesHistory: Array.from({ length: n }, (_, k) => ({ id: id + 'm' + k, scoreA: 21, scoreB: k, teamA: [{ id: 'p1', name: 'A' }], teamB: [{ id: 'p2', name: 'B' }] })), activeMatches: [], rrSettings: { totalCourts: 2, teamSize: 2 } } });
async function fresh(withMissing = false, shortArchive = false) {
  sh(`/tmp/startpg.sh >/dev/null 2>&1; /tmp/mkdb.sh ${DB} >/dev/null 2>&1; psql -q -h /tmp/pgtest -p 55432 -U postgres -d ${DB} -v ON_ERROR_STOP=1 -f ${ROOT}/tests/db/supabase_roles.sql -f ${ROOT}/migrations/002_event_archive.sql`);
  const a = await cl(); const e1 = mkEv('e1', 5), e2 = mkEv('e2', 7), e3 = mkEv('e3', 3), cur = { ...mkEv('cur', 0), status: 'ongoing' };
  const events = [e1, e2, e3, cur].map(e => e.id === 'e1' || e.id === 'e2' ? slim(e) : e);
  await a.query(`update sport_manager_state set rr_settings=$1::jsonb, updated_at=now() where id=1`, [JSON.stringify({ totalCourts: 2, __eventRegistry: { activeEventId: 'cur', events, picAssignments: {} } })]);
  await a.query('insert into sm_event_archive(event_id,data) values($1,$2::jsonb)', ['e1', JSON.stringify(e1)]);
  if (!withMissing) await a.query('insert into sm_event_archive(event_id,data) values($1,$2::jsonb)', ['e2', JSON.stringify(shortArchive ? mkEv('e2', 2) : e2)]);
  return { a, orig: { e1, e2, e3, cur } };
}
const row = async a => (await a.query('select rr_settings, updated_at::text u, (select count(*)::int from pg_class where relname=$1) t from sport_manager_state where id=1', ['sm_event_archive'])).rows[0];
const canon = v => Array.isArray(v) ? v.map(canon) : (v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => [k, canon(v[k])])) : v);
const strip = e => { const o = JSON.parse(JSON.stringify(e)); delete o.archived; delete o._hydrated; return o; };
const runRb = async c => { try { await c.query(fs.readFileSync(ROOT + '/migrations/002_rollback.sql', 'utf8')); return null; } catch (e) { try { await c.query('rollback'); } catch (_) {} return e.message; } };
(async () => {
  // T1 normal
  { const { a, orig } = await fresh(); const b = await row(a).then(r => r); const err = await runRb(a); const r = await row(a);
    const evs = r.rr_settings.__eventRegistry.events;
    chk('T1 rollback normal: tidak error', err === null, err || '');
    chk('T1 semua event kembali PENUH & identik (urutan + isi)', JSON.stringify(canon(evs.map(strip))) === JSON.stringify(canon([orig.e1, orig.e2, orig.e3, orig.cur].map(strip))), 'jumlah=' + evs.length);
    chk('T1 tidak ada stub tersisa', evs.every(e => !e.archived));
    chk('T1 tabel arsip dihapus setelah semua pemeriksaan', r.t === 0);
    chk('T1 updated_at naik (CAS HP lain ditolak)', new Date(r.u) > new Date(b.u), b.u + ' -> ' + r.u); await a.end(); }
  // T2 arsip hilang
  { const { a } = await fresh(true); const b = await row(a); const err = await runRb(a); const r = await row(a);
    chk('T2 arsip hilang: rollback BERHENTI dengan pesan jelas', !!err && /ROLLBACK DIBATALKAN: arsip HILANG untuk event: e2/.test(err), err || 'tidak error!');
    chk('T2 tabel arsip TIDAK dihapus', r.t === 1);
    chk('T2 baris utama TIDAK berubah sama sekali (isi + updated_at)', JSON.stringify(r.rr_settings) === JSON.stringify(b.rr_settings) && r.u === b.u);
    const n = (await a.query('select count(*)::int n from sm_event_archive')).rows[0].n; chk('T2 baris arsip yang ada tetap utuh', n === 1); await a.end(); }
  // T3 arsip lebih pendek dari stub
  { const { a } = await fresh(false, true); const b = await row(a); const err = await runRb(a); const r = await row(a);
    chk('T3 arsip berisi lebih sedikit match dari stub: rollback BERHENTI', !!err && /LEBIH SEDIKIT match/.test(err), err || 'tidak error!');
    chk('T3 tabel tetap ada & baris utama tidak berubah', r.t === 1 && JSON.stringify(r.rr_settings) === JSON.stringify(b.rr_settings) && r.u === b.u); await a.end(); }
  // T4 save bersamaan: HP lain sedang meng-UPDATE (transaksi terbuka) saat rollback dimulai
  { const { a, orig } = await fresh(); const hp = await cl(); await hp.query('begin');
    await hp.query(`update sport_manager_state set rr_settings=jsonb_set(rr_settings,'{marker_hp_lain}','"ada"'), updated_at=clock_timestamp() where id=1`);
    const p = runRb(a); await new Promise(r => setTimeout(r, 600)); await hp.query('commit'); const err = await p; const r = await row(a);
    chk('T4 rollback menunggu save HP lain lalu selesai', err === null, err || '');
    chk('T4 perubahan HP lain (marker) TIDAK hilang', r.rr_settings.marker_hp_lain === 'ada');
    chk('T4 event tetap dipulihkan penuh', r.rr_settings.__eventRegistry.events.every(e => !e.archived) && r.t === 0);
    await hp.end(); await a.end(); }
  // T5 HP dengan updated_at lama (CAS) tidak bisa menimpa hasil rollback
  { const { a } = await fresh(); const old = (await row(a)).u; await runRb(a); const r = await row(a);
    const upd = await a.query(`update sport_manager_state set rr_settings='{"stub_lama":true}'::jsonb where id=1 and updated_at=$1::timestamptz returning id`, [old]);
    chk('T5 save HP lama (CAS pada updated_at lama) ditolak setelah rollback: 0 baris', upd.rowCount === 0, 'rowCount=' + upd.rowCount);
    const r2 = await row(a); chk('T5 hasil rollback tidak tertimpa', !r2.rr_settings.stub_lama && r2.rr_settings.__eventRegistry.events.length === 4); await a.end(); }
  // T7-T11 arsip RUSAK dengan panjang riwayat SAMA (lolos pemeriksaan lama): rollback harus berhenti, tabel & baris utama tidak berubah
  const corrupt = async (name, sqlFix, re) => { const { a } = await fresh(); await a.query(sqlFix); const b = await row(a); const q = (await a.query(fs.readFileSync(ROOT + '/migrations/002_rollback_precheck.sql', 'utf8'))).rows[0];
    const err = await runRb(a); const r = await row(a);
    chk(name + ': rollback BERHENTI', !!err && re.test(err), err || 'tidak error!');
    chk(name + ': tabel arsip TIDAK dihapus, baris utama tidak berubah', r.t === 1 && JSON.stringify(r.rr_settings) === JSON.stringify(b.rr_settings) && r.u === b.u);
    return { a, q }; };
  { const { a, q } = await corrupt('T7 arsip berupa STUB (bukan salinan penuh)', `update sm_event_archive set data = jsonb_set(data - 'attendance', '{archived}', 'true') where event_id='e2'`, /bukan salinan PENUH/); await a.end(); }
  { const { a } = await corrupt('T8 skor satu match berbeda (panjang sama)', `update sm_event_archive set data = jsonb_set(data, '{snapshot,matchesHistory,2,scoreA}', '99') where event_id='e2'`, /TIDAK identik dengan stub/); await a.end(); }
  { const { a } = await corrupt('T9 id pemain tim berbeda (panjang sama)', `update sm_event_archive set data = jsonb_set(data, '{snapshot,matchesHistory,0,teamA,0,id}', '"zzz"') where event_id='e1'`, /TIDAK identik dengan stub/); await a.end(); }
  { const { a } = await corrupt('T10 nama event arsip beda dengan stub', `update sm_event_archive set data = jsonb_set(data, '{name}', '"event lain"') where event_id='e2'`, /identitas arsip/); await a.end(); }
  { const { a, q } = await corrupt('T11 arsip tanpa data kehadiran', `update sm_event_archive set data = data - 'attendance' where event_id='e1'`, /bukan salinan PENUH/);
    chk('T11 pra-pemeriksaan read-only melaporkan arsip bermasalah >= 1', Number(q.arsip_bukan_salinan_penuh_atau_beda_bermasalah) >= 1, JSON.stringify(q)); await a.end(); }
  // T6 pra-pemeriksaan read-only
  { const { a } = await fresh(true); const q = (await a.query(fs.readFileSync(ROOT + '/migrations/002_rollback_precheck.sql', 'utf8'))).rows[0];
    chk('T6 pra-pemeriksaan melaporkan stub tanpa arsip = 1', Number(q.stub_tanpa_arsip_bermasalah) === 1 && Number(q.stub_di_baris_utama) === 2, JSON.stringify(q)); await a.end(); }
  const bad = results.filter(r => !r.ok); console.log(`\nTOTAL ${results.length - bad.length}/${results.length} lulus`); process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
