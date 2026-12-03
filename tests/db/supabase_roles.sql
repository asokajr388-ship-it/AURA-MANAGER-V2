-- Meniru lingkungan Supabase di DB uji lokal: role anon/authenticated/service_role + default ACL (semua hak tabel),
-- sama seperti hasil pembacaan katalog Production (pg_default_acl). Perlindungan sebenarnya = RLS.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
