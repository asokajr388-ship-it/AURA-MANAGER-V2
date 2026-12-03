-- ============================================================================================
-- ROLLBACK 002 (UNTUK REVIEW; BELUM PERNAH DIJALANKAN DI SUPABASE MANA PUN). Semua-atau-tidak-sama-sekali (satu transaksi).
--
-- URUTAN WAJIB:
--   1) Deploy klien dengan ARCHIVE_ENABLED=false dan pastikan SEMUA HP sudah memuat ulang (supaya tidak ada yang mengarsipkan lagi).
--   2) Jalankan migrations/002_rollback_precheck.sql (read-only). Kolom "..._BERMASALAH" harus 0.
--   3) Jalankan file ini. Bila ada arsip yang hilang/rusak, transaksi DIBATALKAN dan TABEL TIDAK DIHAPUS (data tetap utuh).
--
-- Perlindungan:
--   * Baris state dikunci (FOR UPDATE) selama rollback => tidak ada save HP lain yang bisa menyelip di tengah.
--   * updated_at DINAIKKAN secara pasti (> nilai lama, tanpa bergantung now() awal transaksi). Ini WAJIB: HP yang sedang
--     menyimpan memakai updated_at lama sebagai kunci CAS. Jika updated_at tidak berubah, save HP itu (yang masih membawa stub)
--     bisa lolos dan MENIMPA event yang baru dipulihkan. Dengan updated_at naik, save itu ditolak, lalu HP mengambil ulang dan merge.
--   * lock_timeout: kalau baris state sedang dikunci lama oleh proses lain, rollback gagal cepat, bukan menggantung.
-- ============================================================================================
begin;
set local lock_timeout = '10s';

-- 0) Kunci baris utama. Dari sini sampai COMMIT tidak ada save lain yang bisa menulis baris ini.
select 1 from public.sport_manager_state where id = 1 for update;

-- 1) PEMERIKSAAN PRA-SYARAT. Gagal => exception => seluruh transaksi batal => tabel TIDAK di-drop.
do $$
declare
  v_events jsonb;
  v_missing text;
  v_bad     text;
  v_short   text;
begin
  select rr_settings->'__eventRegistry'->'events' into v_events from public.sport_manager_state where id = 1;
  if v_events is null or jsonb_typeof(v_events) <> 'array' then
    raise exception 'ROLLBACK DIBATALKAN: rr_settings.__eventRegistry.events tidak ditemukan/bukan array. Tabel arsip TIDAK dihapus.';
  end if;

  select string_agg(t.e->>'id', ', ') into v_missing
    from jsonb_array_elements(v_events) t(e)
   where (t.e->>'archived')::boolean is true
     and not exists (select 1 from public.sm_event_archive a where a.event_id = t.e->>'id');
  if v_missing is not null then
    raise exception 'ROLLBACK DIBATALKAN: arsip HILANG untuk event: %. Tabel arsip TIDAK dihapus; data tidak diubah.', v_missing;
  end if;

  select string_agg(t.e->>'id', ', ') into v_bad
    from jsonb_array_elements(v_events) t(e)
    join public.sm_event_archive a on a.event_id = t.e->>'id'
   where (t.e->>'archived')::boolean is true
     and (jsonb_typeof(a.data) <> 'object' or not (a.data ? 'snapshot') or jsonb_typeof(a.data->'snapshot') <> 'object');
  if v_bad is not null then
    raise exception 'ROLLBACK DIBATALKAN: isi arsip rusak (tanpa snapshot) untuk event: %. Tabel arsip TIDAK dihapus.', v_bad;
  end if;

  select string_agg(t.e->>'id', ', ') into v_short
    from jsonb_array_elements(v_events) t(e)
    join public.sm_event_archive a on a.event_id = t.e->>'id'
   where (t.e->>'archived')::boolean is true
     and jsonb_array_length(coalesce(a.data->'snapshot'->'matchesHistory','[]'::jsonb)) < jsonb_array_length(coalesce(t.e->'snapshot'->'matchesHistory','[]'::jsonb));
  if v_short is not null then
    raise exception 'ROLLBACK DIBATALKAN: arsip berisi LEBIH SEDIKIT match daripada stub untuk event: %. Tabel arsip TIDAK dihapus.', v_short;
  end if;
end $$;

-- 2) Kembalikan event berstatus archived=true dari arsip (urutan event dipertahankan). Penanda archived/_hydrated dibuang.
update public.sport_manager_state s
   set rr_settings = jsonb_set(s.rr_settings, '{__eventRegistry,events}', (
         select coalesce(jsonb_agg(
                  case when (t.e->>'archived')::boolean is true then (a.data - 'archived' - '_hydrated') else t.e end
                  order by t.ord), '[]'::jsonb)
           from jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') with ordinality as t(e, ord)
           left join public.sm_event_archive a on a.event_id = t.e->>'id' and (t.e->>'archived')::boolean is true),
       true),
       updated_at = greatest(clock_timestamp(), s.updated_at + interval '1 microsecond')
 where s.id = 1;

-- 3) PEMERIKSAAN PASCA-PEMULIHAN. Tidak boleh ada stub tersisa dan jumlah event harus sama. Gagal => batal (tabel tidak di-drop).
do $$
declare v_left int; v_stub int;
begin
  select count(*) into v_left from public.sport_manager_state s, jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e)
   where s.id = 1 and (t.e->>'archived')::boolean is true;
  if v_left <> 0 then
    raise exception 'ROLLBACK DIBATALKAN: % event masih berupa stub/tanpa snapshot setelah pemulihan. Tabel arsip TIDAK dihapus.', v_left;
  end if;
end $$;

-- 4) Baru sekarang tabel dihapus (data penuh sudah ada di baris utama).
drop table if exists public.sm_event_archive;
commit;
