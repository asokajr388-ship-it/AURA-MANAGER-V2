-- ============================================================================================
-- MIGRASI 002c - RETENSI RIWAYAT ARSIP 90 HARI + REVOKE ANON (keputusan Michael, 7 Des 2026).
-- HANYA UNTUK SUPABASE STAGING. JANGAN dijalankan di Production. Prasyarat: 002 dan 002b. Idempotent.
--
-- 1) REVOKE: anon tidak punya hak apa pun atas sm_event_archive (RLS sudah menolak; ini lapisan kedua).
--    authenticated tidak berubah (aplikasi memakai sesi authenticated).
-- 2) RETENSI: fungsi sm_event_archive_history_purge(p_days) menghapus HANYA baris sm_event_archive_history yang
--    changed_at-nya lebih tua dari p_days hari (default 90). TIDAK menyentuh sm_event_archive (arsip utama) maupun
--    sport_manager_state. Hanya service_role yang boleh menjalankan; minimal p_days = 30 (pengaman salah ketik).
--    Penjadwalan: lihat blok pg_cron di bawah (opsional; butuh ekstensi pg_cron di project staging).
-- ============================================================================================
revoke all on public.sm_event_archive from anon;

create or replace function public.sm_event_archive_history_purge(p_days int default 90)
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare n bigint;
begin
  if p_days is null or p_days < 30 then raise exception 'p_days minimal 30 (diberikan: %)', p_days; end if;
  delete from public.sm_event_archive_history where changed_at < now() - make_interval(days => p_days);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.sm_event_archive_history_purge(int) from public, anon, authenticated;
grant execute on function public.sm_event_archive_history_purge(int) to service_role;

-- Opsional (jalankan manual di staging bila pg_cron aktif; tidak dijalankan otomatis oleh file ini):
--   create extension if not exists pg_cron;
--   select cron.schedule('sm_archive_history_purge', '17 3 * * *', $$select public.sm_event_archive_history_purge(90)$$);
-- Batalkan: select cron.unschedule('sm_archive_history_purge');
