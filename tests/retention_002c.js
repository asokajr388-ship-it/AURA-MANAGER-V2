// Uji 002c: purge riwayat 90 hari hanya menyentuh baris riwayat lama; arsip utama aman; hak; revoke anon. DB uji lokal.
const { Client } = require('/home/claude/v2-2c/tests/node_modules/pg'); const { execSync } = require('child_process'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const DB = process.env.DB || 'rt002c'; const P = `psql -q -h /tmp/pgtest -p 55432 -U postgres -d ${DB} -v ON_ERROR_STOP=1`;
execSync(`/tmp/startpg.sh >/dev/null 2>&1; /tmp/mkdb.sh ${DB} >/dev/null 2>&1; ${P} -f ${ROOT}/tests/db/supabase_roles.sql -f ${ROOT}/migrations/002_event_archive.sql -f ${ROOT}/migrations/002b_event_archive_backup.sql -f ${ROOT}/migrations/002c_staging_retention_revoke.sql -f ${ROOT}/migrations/002c_staging_retention_revoke.sql >/dev/null`);
const out = []; const chk = (n, ok, d) => { out.push(ok); console.log((ok ? 'LULUS ' : 'GAGAL ') + n + (d ? '  [' + d + ']' : '')); };
const EMAIL = 'aurasportsclub@aura-manager.app';
const cl = async () => { const c = new Client({ host: '/tmp/pgtest', port: 55432, user: 'postgres', database: DB }); await c.connect(); return c; };
async function as(role, sql, p = []) { const c = await cl(); try { await c.query('begin'); await c.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ email: EMAIL })]); await c.query(`set local role ${role}`); const r = await c.query(sql, p); await c.query('commit'); return { ok: true, r }; } catch (e) { try { await c.query('rollback'); } catch (_) {} return { ok: false, err: e.message }; } finally { await c.end(); } }
const ev = (id, v) => ({ id, name: id, mode: 'match', status: 'finished', attendance: {}, snapshot: { matchesHistory: [{ id: 'm' + v, scoreA: 21, scoreB: v }], activeMatches: [] } });
(async () => {
  const a = await cl();
  // arsip aktif e1 (diubah 2x -> 2 baris riwayat), e2 dihapus -> riwayat DELETE
  await a.query('insert into sm_event_archive(event_id,data) values ($1,$2)', ['e1', ev('e1', 1)]);
  await a.query('update sm_event_archive set data=$2 where event_id=$1', ['e1', ev('e1', 2)]);
  await a.query('update sm_event_archive set data=$2 where event_id=$1', ['e1', ev('e1', 3)]);
  await a.query('insert into sm_event_archive(event_id,data) values ($1,$2)', ['e2', ev('e2', 1)]);
  await a.query('delete from sm_event_archive where event_id=$1', ['e2']);
  const cnt = async () => ({ h: (await a.query('select count(*)::int n from sm_event_archive_history')).rows[0].n, ar: (await a.query('select count(*)::int n from sm_event_archive')).rows[0].n });
  let c0 = await cnt(); chk('awal: 3 baris riwayat (2 UPDATE e1 + 1 DELETE e2), 1 arsip', c0.h === 3 && c0.ar === 1, JSON.stringify(c0));
  // purge tanpa baris lama -> 0
  let r = await a.query('select sm_event_archive_history_purge(90) n'); chk('purge saat semua riwayat baru: 0 dihapus', +r.rows[0].n === 0 && (await cnt()).h === 3, r.rows[0].n);
  // tuakan: 1 baris e1 = 91 hari, 1 baris e1 = 89 hari, DELETE e2 = 200 hari
  const ids = (await a.query('select id, event_id, op from sm_event_archive_history order by id')).rows;
  await a.query(`update sm_event_archive_history set changed_at = now() - interval '91 days' where id=$1`, [ids[0].id]);
  await a.query(`update sm_event_archive_history set changed_at = now() - interval '89 days' where id=$1`, [ids[1].id]);
  await a.query(`update sm_event_archive_history set changed_at = now() - interval '200 days' where id=$1`, [ids[2].id]);
  const before = (await a.query('select data from sm_event_archive where event_id=$1', ['e1'])).rows[0].data;
  r = await a.query('select sm_event_archive_history_purge(90) n'); const left = (await a.query('select id from sm_event_archive_history')).rows.map(x => x.id);
  chk('purge 90 hari: hapus tepat yang 91 & 200 hari; yang 89 hari tetap', +r.rows[0].n === 2 && left.length === 1 && left[0] === ids[1].id, 'dihapus=' + r.rows[0].n + ' sisa=' + left);
  const after = (await a.query('select data from sm_event_archive where event_id=$1', ['e1'])).rows[0].data; const c1 = await cnt();
  chk('arsip utama TIDAK tersentuh (isi e1 identik, 1 baris)', JSON.stringify(after) === JSON.stringify(before) && c1.ar === 1);
  r = await a.query('select sm_event_archive_history_purge(90) n'); chk('purge ulang idempotent: 0', +r.rows[0].n === 0);
  // purge tidak memicu riwayat baru & tidak menyentuh state
  await a.query(`insert into sport_manager_state(id, rr_settings) values (1, '{"__eventRegistry":{"events":[]}}') on conflict (id) do nothing`);
  const st0 = (await a.query('select rr_settings::text t from sport_manager_state where id=1')).rows[0].t; await a.query('select sm_event_archive_history_purge(90)');
  chk('sport_manager_state tidak berubah oleh purge', (await a.query('select rr_settings::text t from sport_manager_state where id=1')).rows[0].t === st0);
  // pengaman
  for (const d of [0, 7, 29, null]) { const x = await a.query('select sm_event_archive_history_purge($1) n', [d]).then(() => 'ok', e => e.message); chk(`pengaman p_days=${d} ditolak`, x !== 'ok', x); }
  // hak
  for (const role of ['anon', 'authenticated']) { const x = await as(role, 'select sm_event_archive_history_purge(90)'); chk(`${role} tidak boleh menjalankan purge`, !x.ok, x.err); }
  const sr = await as('service_role', 'select sm_event_archive_history_purge(90) n'); chk('service_role boleh menjalankan purge', sr.ok);
  // revoke anon
  let x = await as('anon', 'select 1 from sm_event_archive limit 1'); chk('anon: SELECT sm_event_archive ditolak (permission denied)', !x.ok && /permission denied/i.test(x.err), x.err);
  x = await as('anon', `insert into sm_event_archive(event_id,data) values ('z','{}')`); chk('anon: INSERT ditolak', !x.ok, x.err);
  x = await as('authenticated', 'select count(*)::int n from sm_event_archive'); chk('authenticated (akun bersama) tetap bisa membaca arsip', x.ok && x.r.rows[0].n === 1);
  x = await as('authenticated', `update sm_event_archive set data=data where event_id='e1'`); chk('authenticated tetap bisa menulis arsip (upsert aplikasi)', x.ok);
  // rollback 002c
  execSync(`${P} -f ${ROOT}/migrations/002c_rollback.sql >/dev/null`);
  const fn = (await a.query(`select count(*)::int n from pg_proc where proname='sm_event_archive_history_purge'`)).rows[0].n; chk('rollback 002c: fungsi purge hilang, riwayat/arsip utuh', fn === 0 && (await cnt()).ar === 1 && (await cnt()).h === 1);
  await a.end(); console.log(`\nTOTAL ${out.filter(Boolean).length}/${out.length} lulus`); process.exit(out.every(Boolean) ? 0 : 1);
})().catch(e => { console.error('ERR', e); process.exit(2); });
