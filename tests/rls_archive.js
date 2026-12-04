// Uji RLS/privilege sm_event_archive di DB uji lokal + paritas dengan katalog Production (dibaca read-only 3 Des 2026).
const { Client } = require('/home/claude/v2-remote/tests/node_modules/pg'); const { execSync } = require('child_process'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const DB = process.env.DB || 'rls002';
execSync(`/tmp/startpg.sh >/dev/null 2>&1; /tmp/mkdb.sh ${DB} >/dev/null 2>&1; psql -q -h /tmp/pgtest -p 55432 -U postgres -d ${DB} -v ON_ERROR_STOP=1 -f ${ROOT}/tests/db/supabase_roles.sql -f ${ROOT}/migrations/002_event_archive.sql`, { stdio: 'pipe' });
const out = []; const chk = (n, ok, d) => { out.push(ok); console.log((ok ? 'LULUS ' : 'GAGAL ') + n + (d ? '  [' + d + ']' : '')); };
const EMAIL = 'aurasportsclub@aura-manager.app';
async function as(role, email, sql, p = []) { const c = new Client({ host: '/tmp/pgtest', port: 55432, user: 'postgres', database: DB }); await c.connect();
  try { await c.query('begin'); await c.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify(email ? { email } : {})]); await c.query(`set local role ${role}`); const r = await c.query(sql, p); await c.query('commit'); return { ok: true, rows: r.rows, n: r.rowCount }; }
  catch (e) { try { await c.query('rollback'); } catch (_) {} return { ok: false, err: e.message }; } finally { await c.end(); } }
const ev = JSON.stringify({ id: 'x', snapshot: { matchesHistory: [] } });
(async () => {
  const ins = 'insert into sm_event_archive(event_id,data) values($1,$2::jsonb) on conflict (event_id) do update set data=excluded.data';
  let r = await as('authenticated', EMAIL, ins, ['x', ev]); chk('akun bersama (authenticated): INSERT/upsert boleh', r.ok && r.n === 1, r.err || '');
  r = await as('authenticated', EMAIL, 'select event_id from sm_event_archive'); chk('akun bersama: SELECT boleh & melihat baris', r.ok && r.n === 1, r.err || '');
  r = await as('authenticated', EMAIL, `update sm_event_archive set data=data||'{"k":1}'::jsonb where event_id='x'`); chk('akun bersama: UPDATE boleh', r.ok && r.n === 1, r.err || '');
  r = await as('authenticated', 'orang.lain@example.com', 'select event_id from sm_event_archive'); chk('authenticated email LAIN: SELECT 0 baris (RLS)', r.ok && r.n === 0, r.err || '');
  r = await as('authenticated', 'orang.lain@example.com', ins, ['y', ev]); chk('authenticated email LAIN: INSERT DITOLAK (RLS)', !r.ok && /row-level security/.test(r.err), r.err || 'tidak ditolak!');
  r = await as('authenticated', 'orang.lain@example.com', `update sm_event_archive set data='{"snapshot":{}}' where event_id='x'`); chk('authenticated email LAIN: UPDATE 0 baris', r.ok && r.n === 0, r.err || '');
  r = await as('authenticated', 'orang.lain@example.com', `delete from sm_event_archive where event_id='x'`); chk('authenticated email LAIN: DELETE 0 baris', r.ok && r.n === 0, r.err || '');
  r = await as('anon', null, 'select event_id from sm_event_archive'); chk('anon: SELECT 0 baris (grant ada seperti Production, RLS menolak)', r.ok && r.n === 0, r.err || '');
  r = await as('anon', null, ins, ['z', ev]); chk('anon: INSERT DITOLAK (RLS)', !r.ok && /row-level security/.test(r.err), r.err || 'tidak ditolak!');
  r = await as('authenticated', EMAIL, `delete from sm_event_archive where event_id='x'`); chk('akun bersama: DELETE boleh', r.ok && r.n === 1, r.err || '');
  // paritas dengan Production (nilai dari pg_class/pg_policy/information_schema Production)
  const a = new Client({ host: '/tmp/pgtest', port: 55432, user: 'postgres', database: DB }); await a.connect();
  const cls = (await a.query(`select relrowsecurity r, relforcerowsecurity f from pg_class where relname='sm_event_archive'`)).rows[0];
  chk('paritas: RLS aktif & tidak FORCE (Production: rls=true, force=false)', cls.r === true && cls.f === false, JSON.stringify(cls));
  const pol = (await a.query(`select polname, polcmd, (select string_agg(rolname,',') from pg_roles where oid = any(polroles)) roles, pg_get_expr(polqual,polrelid) q, pg_get_expr(polwithcheck,polrelid) w from pg_policy where polrelid='sm_event_archive'::regclass`)).rows;
  const prodExpr = "((auth.jwt() ->> 'email'::text) = 'aurasportsclub@aura-manager.app'::text)";
  chk('paritas: satu policy FOR ALL to authenticated, ekspresi email IDENTIK dengan sm_court_score Production', pol.length === 1 && pol[0].polcmd === '*' && pol[0].roles === 'authenticated' && pol[0].q === prodExpr && pol[0].w === prodExpr, JSON.stringify(pol));
  const gr = (await a.query(`select grantee, string_agg(privilege_type, ',' order by privilege_type) p from information_schema.role_table_grants where table_name='sm_event_archive' and grantee in ('anon','authenticated','service_role') group by 1 order by 1`)).rows;
  const prodPrivs = 'DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE';
  chk('paritas: privilege tabel anon/authenticated/service_role = Production (semua hak, RLS yang melindungi)', gr.length === 3 && gr.every(x => x.p === prodPrivs), JSON.stringify(gr));
  const pub = (await a.query(`select count(*)::int n from pg_publication_tables where tablename='sm_event_archive'`)).rows[0].n; chk('arsip tidak ada di publication Realtime (tidak menyiarkan ke semua HP)', pub === 0);
  await a.end(); const bad = out.filter(x => !x).length; console.log(`\nTOTAL ${out.length - bad}/${out.length} lulus`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
