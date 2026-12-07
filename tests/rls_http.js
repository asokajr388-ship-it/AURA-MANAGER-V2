// Uji RLS/grants lewat PostgREST ASLI (HTTP + JWT HS256) terhadap DB uji lokal (BUKAN Production, BUKAN Supabase Auth).
// Sesi: anon (tanpa JWT & JWT role=anon), authenticated akun bersama, authenticated email lain, service_role, JWT kedaluwarsa/salah tanda tangan.
const { Client } = require('/home/claude/v2-remote/tests/node_modules/pg'); const { execSync, spawn } = require('child_process'); const crypto = require('crypto'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const DB = process.env.DB || 'http003'; const PORT = 3055; const SECRET = 'uji-lokal-rahasia-minimal-32-karakter-xxxxxxxx'; const BIN = process.env.PGRST || '/tmp/pgrst/postgrest';
const P = `psql -q -h /tmp/pgtest -p 55432 -U postgres -d ${DB} -v ON_ERROR_STOP=1`;
execSync(`/tmp/startpg.sh >/dev/null 2>&1; /tmp/mkdb.sh ${DB} >/dev/null 2>&1; ${P} -f ${ROOT}/tests/db/supabase_roles.sql >/dev/null 2>&1`);
// Meniru RLS tabel state Production (katalog Production 3 Des 2026): RLS aktif, policy SELECT + UPDATE TO authenticated dgn email akun bersama; grant default semua hak.
execSync(`${P} -c "grant all on all tables in schema public to anon, authenticated, service_role; alter table public.sport_manager_state enable row level security; drop policy if exists st_sel on public.sport_manager_state; drop policy if exists st_upd on public.sport_manager_state; create policy st_sel on public.sport_manager_state for select to authenticated using ((auth.jwt() ->> 'email'::text) = 'aurasportsclub@aura-manager.app'::text); create policy st_upd on public.sport_manager_state for update to authenticated using ((auth.jwt() ->> 'email'::text) = 'aurasportsclub@aura-manager.app'::text) with check ((auth.jwt() ->> 'email'::text) = 'aurasportsclub@aura-manager.app'::text);" >/dev/null 2>&1`);
execSync(`${P} -f ${ROOT}/migrations/002_event_archive.sql -f ${ROOT}/migrations/002b_event_archive_backup.sql ${process.env.WITH_002C ? "-f " + ROOT + "/migrations/002c_staging_retention_revoke.sql" : ""} >/dev/null 2>&1`);
execSync(`${P} -c "do \\$\\$ begin if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator noinherit login; end if; end \\$\\$; grant anon, authenticated, service_role to authenticator; grant usage on schema auth to anon, authenticated, service_role;" >/dev/null 2>&1`);
const b64 = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const jwt = (claims, secret = SECRET) => { const h = b64({ alg: 'HS256', typ: 'JWT' }), p = b64(claims); return `${h}.${p}.${crypto.createHmac('sha256', secret).update(h + '.' + p).digest('base64url')}`; };
const now = Math.floor(Date.now() / 1000); const EMAIL = 'aurasportsclub@aura-manager.app';
const T = { anonKey: jwt({ role: 'anon', iat: now, exp: now + 3600 }), shared: jwt({ role: 'authenticated', email: EMAIL, sub: 'u1', aud: 'authenticated', iat: now, exp: now + 3600 }),
  other: jwt({ role: 'authenticated', email: 'orang.lain@example.com', sub: 'u2', aud: 'authenticated', iat: now, exp: now + 3600 }), service: jwt({ role: 'service_role', iat: now, exp: now + 3600 }),
  expired: jwt({ role: 'authenticated', email: EMAIL, exp: now - 60 }), badsig: jwt({ role: 'authenticated', email: EMAIL, exp: now + 3600 }, 'rahasia-salah-rahasia-salah-rahasia-salah') };
const out = []; const chk = (n, ok, d) => { out.push(ok); console.log((ok ? 'LULUS ' : 'GAGAL ') + n + (d ? '  [' + String(d).slice(0, 180) + ']' : '')); };
const cfg = `/tmp/pgrst/rls.conf`; fs.writeFileSync(cfg, `db-uri = "postgres://authenticator@/${DB}?host=/tmp/pgtest&port=55432"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "${SECRET}"\nserver-host = "127.0.0.1"\nserver-port = ${PORT}\ndb-pool = 4\n`);
const call = async (method, p, tok, body, extra = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) }); let j = null; const t = await r.text(); try { j = t ? JSON.parse(t) : null; } catch (_) { j = t; } return { s: r.status, j }; };
const ev = (id, n) => ({ id, name: id, mode: 'match', status: 'finished', attendance: { p1: true }, snapshot: { matchesHistory: Array.from({ length: n }, (_, k) => ({ id: id + k })) } });
(async () => {
  const srv = spawn(BIN, [cfg], { stdio: ['ignore', 'pipe', 'pipe'] }); let log = ''; srv.stderr.on('data', d => log += d); srv.stdout.on('data', d => log += d);
  for (let i = 0; i < 50; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.status && r.status !== 503) break; } catch (_) {} await new Promise(r => setTimeout(r, 200)); }
  const adm = new Client({ host: '/tmp/pgtest', port: 55432, user: 'postgres', database: DB }); await adm.connect();
  const up = { 'prefer': 'resolution=merge-duplicates,return=representation' };
  // --- akun bersama (authenticated, email benar)
  let r = await call('POST', '/sm_event_archive?on_conflict=event_id', T.shared, { event_id: 'e1', data: ev('e1', 3) }, up); chk('[HTTP authenticated akun bersama] upsert arsip: 201', r.s === 201 && r.j && r.j[0].event_id === 'e1', r.s + ' ' + JSON.stringify(r.j).slice(0, 80));
  r = await call('GET', '/sm_event_archive?event_id=eq.e1&select=data', T.shared); chk('[akun bersama] baca arsip: 200 + isi benar', r.s === 200 && r.j.length === 1 && r.j[0].data.id === 'e1');
  r = await call('POST', '/sm_event_archive?on_conflict=event_id', T.shared, { event_id: 'e1', data: { ...ev('e1', 3), name: 'diubah' } }, up); chk('[akun bersama] upsert isi berbeda: berhasil', r.s === 201 || r.s === 200, r.s);
  r = await call('GET', '/sm_event_archive_history?event_id=eq.e1', T.shared); chk('[akun bersama] riwayat otomatis tercatat dan bisa dibaca', r.s === 200 && r.j.length === 1 && r.j[0].op === 'UPDATE', r.s + ' ' + JSON.stringify(r.j).slice(0, 80));
  r = await call('POST', '/sm_event_archive_history', T.shared, { event_id: 'x', op: 'UPDATE', data: {} }); chk('[akun bersama] menulis riwayat DITOLAK (403)', r.s === 403 || r.s === 401, r.s + ' ' + JSON.stringify(r.j).slice(0, 80));
  r = await call('DELETE', '/sm_event_archive_history', T.shared); chk('[akun bersama] menghapus riwayat DITOLAK', r.s === 403 || r.s === 401, r.s);
  r = await call('POST', '/rpc/sm_event_archive_restore', T.shared, { p_event_id: 'e1' }); chk('[akun bersama] memanggil fungsi pemulihan DITOLAK', r.s === 403 || r.s === 401, r.s + ' ' + JSON.stringify(r.j).slice(0, 80));
  // --- email lain
  r = await call('GET', '/sm_event_archive', T.other); chk('[authenticated email LAIN] baca arsip: 200 tetapi 0 baris (RLS)', r.s === 200 && Array.isArray(r.j) && r.j.length === 0, r.s + ' n=' + (r.j && r.j.length));
  r = await call('POST', '/sm_event_archive', T.other, { event_id: 'z', data: ev('z', 1) }); chk('[email LAIN] tulis arsip DITOLAK (RLS)', r.s === 403 || r.s === 401, r.s + ' ' + JSON.stringify(r.j).slice(0, 90));
  r = await call('PATCH', '/sm_event_archive?event_id=eq.e1', T.other, { data: { snapshot: {} } }, { prefer: 'return=representation' }); chk('[email LAIN] ubah arsip: 0 baris terpengaruh', (r.s === 200 && r.j.length === 0) || r.s === 404, r.s);
  r = await call('DELETE', '/sm_event_archive?event_id=eq.e1', T.other, undefined, { prefer: 'return=representation' }); chk('[email LAIN] hapus arsip: 0 baris terpengaruh', (r.s === 200 && r.j.length === 0) || r.s === 404, r.s);
  r = await call('GET', '/sm_event_archive_history', T.other); chk('[email LAIN] riwayat: 0 baris', r.s === 200 && r.j.length === 0);
  r = await call('GET', '/sport_manager_state?select=id', T.other); chk('[email LAIN] tabel state utama: 0 baris (RLS yang sudah ada di Production)', r.s === 200 && r.j.length === 0, r.s);
  r = await call('GET', '/sport_manager_state?select=id', T.shared); chk('[akun bersama] tabel state utama terbaca (policy SELECT Production)', r.s === 200 && r.j.length === 1, r.s);
  r = await call('PATCH', '/sport_manager_state?id=eq.1', T.other, { rr_phase: 'x' }, { prefer: 'return=representation' }); chk('[email LAIN] ubah state utama: 0 baris', r.s === 200 && r.j.length === 0, r.s);
  // --- anon
  for (const [nm, tok] of [['tanpa JWT', null], ['JWT role=anon', T.anonKey]]) {
    r = await call('GET', '/sm_event_archive', tok); if (process.env.WITH_002C) chk(`[anon ${nm}] baca arsip DITOLAK (revoke 002c)`, r.s === 401 || r.s === 403, r.s); else chk(`[anon ${nm}] baca arsip: 0 baris (grant ada seperti Production, RLS menolak)`, r.s === 200 && r.j.length === 0, r.s);
    r = await call('POST', '/sm_event_archive', tok, { event_id: 'a', data: ev('a', 1) }); chk(`[anon ${nm}] tulis arsip DITOLAK`, r.s === 401 || r.s === 403, r.s);
    r = await call('GET', '/sm_event_archive_history', tok); chk(`[anon ${nm}] baca riwayat DITOLAK (permission denied)`, r.s === 401 || r.s === 403, r.s);
    r = await call('GET', '/sport_manager_state?select=id', tok); chk(`[anon ${nm}] state utama: 0 baris`, r.s === 200 && r.j.length === 0, r.s);
    r = await call('POST', '/rpc/sm_event_archive_restore', tok, { p_event_id: 'e1' }); chk(`[anon ${nm}] fungsi pemulihan DITOLAK`, r.s === 401 || r.s === 403, r.s);
  }
  // --- JWT buruk
  r = await call('GET', '/sm_event_archive', T.expired); chk('[JWT kedaluwarsa] ditolak 401', r.s === 401, r.s + ' ' + JSON.stringify(r.j).slice(0, 60));
  r = await call('GET', '/sm_event_archive', T.badsig); chk('[JWT tanda tangan salah] ditolak 401', r.s === 401, r.s);
  // --- hapus lalu pulihkan oleh operator (service_role)
  r = await call('DELETE', '/sm_event_archive?event_id=eq.e1', T.shared, undefined, { prefer: 'return=representation' }); chk('[akun bersama] hapus arsip e1 berhasil (isi masuk riwayat)', r.s === 200 && r.j.length === 1, r.s);
  r = await call('POST', '/rpc/sm_event_archive_restore', T.service, { p_event_id: 'e1' }); chk('[service_role] pemulihan arsip berhasil (1)', r.s === 200 && Number(r.j) === 1, r.s + ' ' + JSON.stringify(r.j));
  r = await call('GET', '/sm_event_archive?event_id=eq.e1&select=data', T.shared); chk('[akun bersama] arsip e1 kembali terbaca, isi = versi terakhir', r.s === 200 && r.j.length === 1 && r.j[0].data.name === 'diubah');
  // --- Realtime: arsip tidak disiarkan
  const pub = (await adm.query(`select count(*)::int n from pg_publication_tables where tablename in ('sm_event_archive','sm_event_archive_history')`)).rows[0].n; chk('arsip & riwayat tidak ada di publication Realtime', pub === 0);
  await adm.end(); srv.kill(); const bad = out.filter(x => !x).length; console.log(`\nTOTAL ${out.length - bad}/${out.length} lulus`); if (bad) console.log(log.slice(-800)); process.exit(bad ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
