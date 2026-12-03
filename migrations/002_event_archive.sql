-- ============================================================================================
-- MIGRASI 002 - ARSIP EVENT (TAHAP 2C, PROTOTIPE). UNTUK REVIEW. BELUM DITERAPKAN KE SUPABASE MANA PUN
-- selain database uji lokal. Murni TAMBAHAN: tidak mengubah/menghapus tabel, kolom, atau data yang ada.
-- Aman dijalankan ulang (idempotent).
--
-- Kecocokan dengan konfigurasi Production (dibaca read-only dari katalog Supabase Production, 3 Des 2026):
--   * Semua tabel public Production: RLS AKTIF, tidak FORCE RLS.
--   * Policy memakai pola:  TO authenticated  USING/WITH CHECK ((auth.jwt() ->> 'email') = 'aurasportsclub@aura-manager.app')
--       - sm_court_score        : satu policy FOR ALL  ("sm_court_score_shared_all")
--       - sport_manager_state   : SELECT + UPDATE
--     => tabel arsip memakai satu policy FOR ALL dengan ekspresi yang sama (perlu SELECT, INSERT/UPDATE (upsert), DELETE).
--   * Privilege tabel Production (default ACL Supabase): anon, authenticated, service_role = SEMUA hak tabel;
--     perlindungan sebenarnya adalah RLS (tidak ada policy untuk anon => anon ditolak). Tabel baru di schema public
--     mewarisi default ACL yang sama, jadi tidak ada GRANT tambahan di sini (paritas dengan Production).
--     OPSIONAL pengetatan (di luar paritas, tidak mengubah aplikasi karena app selalu login sebagai authenticated):
--       revoke all on public.sm_event_archive from anon;
--   * Replica identity, trigger, dan publication Realtime TIDAK disentuh. Tabel arsip tidak ditambahkan ke publication
--     supabase_realtime (sengaja: perubahan arsip tidak perlu disiarkan ke semua HP).
-- ============================================================================================
create table if not exists public.sm_event_archive (
  event_id    text primary key,
  data        jsonb not null,                       -- seluruh objek event (termasuk snapshot penuh) saat diarsipkan
  archived_at timestamptz not null default now(),
  constraint sm_event_archive_data_is_event check (jsonb_typeof(data) = 'object' and data ? 'snapshot')
);
alter table public.sm_event_archive enable row level security;
drop policy if exists "sm_event_archive_shared_all" on public.sm_event_archive;
create policy "sm_event_archive_shared_all" on public.sm_event_archive
  for all to authenticated
  using      ((auth.jwt() ->> 'email'::text) = 'aurasportsclub@aura-manager.app'::text)
  with check ((auth.jwt() ->> 'email'::text) = 'aurasportsclub@aura-manager.app'::text);

-- Pemeriksaan paritas (jalankan di Production secara READ-ONLY dan di DB uji, bandingkan hasilnya):
--   select relname, relrowsecurity, relforcerowsecurity from pg_class where relname in ('sm_court_score','sm_event_archive');
--   select tablename, policyname, cmd, roles, qual, with_check from pg_policies where tablename in ('sm_court_score','sm_event_archive');
--   select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
--    where table_schema = 'public' and table_name in ('sm_court_score','sm_event_archive') group by 1, 2 order by 1, 2;
