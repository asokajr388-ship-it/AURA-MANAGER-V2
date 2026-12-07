-- Rollback 002c (STAGING): hapus fungsi purge; kembalikan hak anon seperti default Supabase (RLS tetap menolak anon).
-- Riwayat dan arsip tidak disentuh.
drop function if exists public.sm_event_archive_history_purge(int);
grant all on public.sm_event_archive to anon;
