// Uji 002b: riwayat/backup arsip + pemulihan + privilege (DB uji lokal, BUKAN Production).
const { Client } = require('/home/claude/v2-remote/tests/node_modules/pg'); const { execSync } = require('child_process'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const DB = process.env.DB || 'bk002';
execSync(`/tmp/startpg.sh >/dev/null 2>&1; /tmp/mkdb.sh ${DB} >/dev/null 2>&1; psql -q -h /tmp/pgtest -p 55432 -U postgres -d ${DB} -v ON_ERROR_STOP=1 -f ${ROOT}/tests/db/supabase_roles.sql -f ${ROOT}/migrations/002_event_archive.sql -f ${ROOT}/migrations/002b_event_archive_backup.sql >/dev/null 2>&1`);
// idempotent: jalankan ulang tanpa error
execSync(`psql -q -h /tmp/pgtest -p 55432 -U postgres -d ${DB} -v ON_ERROR_STOP=1 -f ${ROOT}/migrations/002_event_archive.sql -f ${ROOT}/migrations/002b_event_archive_backup.sql >/dev/null 2>&1`);
const out = []; const chk = (n, ok, d) => { out.push(ok); console.log((ok ? 'LULUS ' : 'GAGAL ') + n + (d ? '  [' + d + ']' : '')); };
const EMAIL = 'aurasportsclub@aura-manager.app';
const cl = async () => { const c = new Client({ host: '/tmp/pgtest', port: 55432, user: 'postgres', database: DB }); await c.connect(); return c; };
async function as(role, email, sql, p = []) { const c = await cl(); try { await c.query('begin'); await c.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify(email ? { email } : {})]); await c.query(`set local role ${role}`); const r = await c.query(sql, p); await c.query('commit'); return { ok: true, n: r.rowCount, rows: r.rows }; }
  catch (e) { try { await c.query('rollback'); } catch (_) {} return { ok: false, err: e.message }; } finally { await c.end(); } }
const ev = (id, n, extra = {}) => ({ id, name: id, mode: 'match', status: 'finished', attendance: { p1: true }, snapshot: { matchesHistory: Array.from({ length: n }, (_, k) => ({ id: id + k, scoreA: 21, scoreB: k })), activeMatches: [] }, ...extra });
(async () => {
  const a = await cl(); const hc = async (id) => (await a.query('select count(*)::int n from sm_event_archive_history where event_id=$1', [id])).rows[0].n;
  const up = 'insert into sm_event_archive(event_id,data) values($1,$2::jsonb) on conflict (event_id) do update set data=excluded.data, archived_at=now()';
  const asEmail = (sql, p) => as('authenticated', EMAIL, sql, p);
  let r = await asEmail(up, ['e1', JSON.stringify(ev('e1', 3))]); chk('upsert pertama (INSERT) oleh akun bersama berhasil', r.ok);
  chk('INSERT pertama tidak membuat riwayat', (await hc('e1')) === 0);
  await asEmail(up, ['e1', JSON.stringify(ev('e1', 3))]); chk('upsert ulang IDENTIK tidak menambah riwayat (tidak membengkak)', (await hc('e1')) === 0);
  r = await asEmail(up, ['e1', JSON.stringify(ev('e1', 3, { name: 'diubah' }))]); chk('upsert isi BERBEDA oleh klien: berhasil & versi lama masuk riwayat (op UPDATE)', r.ok && (await hc('e1')) === 1);
  const h1 = (await a.query(`select op, data->>'name' nm from sm_event_archive_history where event_id='e1'`)).rows[0]; chk('riwayat berisi versi LAMA (nama asli)', h1.op === 'UPDATE' && h1.nm === 'e1', JSON.stringify(h1));
  r = await asEmail(`delete from sm_event_archive where event_id='e1'`); chk('klien menghapus baris arsip: berhasil & isi terakhir masuk riwayat (op DELETE)', r.ok && r.n === 1 && (await hc('e1')) === 2);
  const lastDel = (await a.query(`select op, data->>'name' nm from sm_event_archive_history where event_id='e1' order by id desc limit 1`)).rows[0]; chk('riwayat DELETE berisi isi terakhir (nama "diubah")', lastDel.op === 'DELETE' && lastDel.nm === 'diubah');
  // pemulihan arsip
  r = await as('service_role', null, `select sm_event_archive_restore('e1') n`); chk('operator memulihkan arsip dari riwayat TERBARU', r.ok && r.rows[0].n === 1 && (await a.query(`select data->>'name' nm from sm_event_archive where event_id='e1'`)).rows[0].nm === 'diubah');
  const first = (await a.query(`select id from sm_event_archive_history where event_id='e1' and op='UPDATE'`)).rows[0].id;
  r = await as('service_role', null, `select sm_event_archive_restore('e1', $1) n`, [first]); chk('operator memulihkan versi TERTENTU (id riwayat) -> nama asli kembali', r.ok && (await a.query(`select data->>'name' nm from sm_event_archive where event_id='e1'`)).rows[0].nm === 'e1');
  r = await as('service_role', null, `select sm_event_archive_restore('tidak-ada') n`); chk('pemulihan event tanpa riwayat mengembalikan 0 (tidak error)', r.ok && r.rows[0].n === 0);
  // privilege
  r = await asEmail('select count(*)::int n from sm_event_archive_history'); chk('akun bersama BOLEH membaca riwayat', r.ok && r.rows[0].n >= 2);
  r = await asEmail(`insert into sm_event_archive_history(event_id,op,data) values('x','UPDATE','{}')`); chk('akun bersama TIDAK boleh menulis riwayat (INSERT ditolak)', !r.ok && /permission denied/.test(r.err), r.err || 'tidak ditolak!');
  r = await asEmail(`delete from sm_event_archive_history`); chk('akun bersama TIDAK boleh menghapus riwayat', !r.ok && /permission denied/.test(r.err), r.err || '');
  r = await asEmail(`update sm_event_archive_history set data='{}'`); chk('akun bersama TIDAK boleh mengubah riwayat', !r.ok && /permission denied/.test(r.err), r.err || '');
  r = await as('authenticated', 'orang.lain@example.com', 'select count(*)::int n from sm_event_archive_history'); chk('authenticated email LAIN: riwayat 0 baris (RLS)', r.ok && r.rows[0].n === 0);
  r = await as('anon', null, 'select count(*)::int n from sm_event_archive_history'); chk('anon: tidak boleh membaca riwayat (permission denied)', !r.ok && /permission denied/.test(r.err), r.err || '');
  r = await asEmail(`select sm_event_archive_restore('e1')`); chk('klien TIDAK boleh memanggil fungsi pemulihan (authenticated)', !r.ok && /permission denied/.test(r.err), r.err || 'tidak ditolak!');
  r = await as('anon', null, `select sm_event_restore_deleted('e1')`); chk('anon TIDAK boleh memanggil fungsi pemulihan event', !r.ok && /permission denied/.test(r.err), r.err || '');
  // pemulihan event yang DIHAPUS dari registry
  const e2 = ev('e2', 4); const cur = { ...ev('cur', 0), status: 'ongoing' };
  await a.query(`update sport_manager_state set rr_settings=$1::jsonb, updated_at=now() where id=1`, [JSON.stringify({ totalCourts: 2, __eventRegistry: { activeEventId: 'cur', events: [cur, { ...e2, archived: true, attendance: undefined, snapshot: { matchesHistory: [], activeMatches: [] } }], picAssignments: {} } })]);
  await asEmail(up, ['e2', JSON.stringify(e2)]);
  // klien menghapus event (state utama) lalu arsip, seperti deleteEvent
  await a.query(`update sport_manager_state set rr_settings=jsonb_set(rr_settings,'{__eventRegistry,events}', (select jsonb_agg(t.e) from jsonb_array_elements(rr_settings->'__eventRegistry'->'events') t(e) where t.e->>'id'<>'e2'))`);
  await asEmail(`delete from sm_event_archive where event_id='e2'`);
  const u0 = (await a.query('select updated_at u from sport_manager_state')).rows[0].u;
  r = await as('service_role', null, `select sm_event_restore_deleted('e2') n`); chk('event yang terhapus dipulihkan dari riwayat sebagai event PENUH', r.ok && r.rows[0].n === 1);
  const row = (await a.query('select rr_settings, updated_at u from sport_manager_state')).rows[0]; const e = row.rr_settings.__eventRegistry.events.find(x => x.id === 'e2');
  chk('event pulih: penuh (bukan stub), isi identik dengan aslinya, status selesai', !!e && !e.archived && e.status === 'finished' && JSON.stringify(e.snapshot.matchesHistory) === JSON.stringify(e2.snapshot.matchesHistory) && JSON.stringify(e.attendance) === JSON.stringify(e2.attendance));
  chk('event lain di registry tidak berubah (cur tetap ada & urutan terjaga)', row.rr_settings.__eventRegistry.events[0].id === 'cur' && row.rr_settings.__eventRegistry.activeEventId === 'cur');
  chk('updated_at naik pasti (save HP yang sedang berjalan ditolak CAS, bukan menimpa)', new Date(row.u) > new Date(u0));
  r = await as('service_role', null, `select sm_event_restore_deleted('e2') n`); chk('memulihkan event yang masih ada ditolak (tidak menggandakan)', !r.ok && /masih ada di registry/.test(r.err), r.err || 'tidak ditolak!');
  // rollback 002b
  await a.query(require('fs').readFileSync(ROOT + '/migrations/002b_rollback.sql', 'utf8'));
  const left = (await a.query(`select (select count(*) from pg_trigger where tgname='sm_event_archive_hist')::int t, (select count(*) from pg_class where relname='sm_event_archive_history')::int h`)).rows[0];
  chk('rollback 002b: trigger & fungsi dihapus, TABEL RIWAYAT DIPERTAHANKAN, data arsip tidak tersentuh', left.t === 0 && left.h === 1 && (await a.query('select count(*)::int n from sm_event_archive')).rows[0].n >= 1, JSON.stringify(left));
  await a.end(); const bad = out.filter(x => !x).length; console.log(`\nTOTAL ${out.length - bad}/${out.length} lulus`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
