-- ROLLBACK 002b (UNTUK REVIEW). Menghapus trigger + fungsi pemulihan. TABEL RIWAYAT SENGAJA DIPERTAHANKAN (aman; hapus manual
-- hanya setelah diekspor: pg_dump -t public.sm_event_archive_history). Tidak menyentuh sm_event_archive atau sport_manager_state.
begin;
drop trigger if exists sm_event_archive_hist on public.sm_event_archive;
drop function if exists public.sm_event_archive_hist_trg();
drop function if exists public.sm_event_archive_restore(text, bigint);
drop function if exists public.sm_event_restore_deleted(text, bigint);
commit;
