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

-- Fungsi bantu SEMENTARA (hanya ada di sesi ini, hilang saat selesai; tidak mengubah schema permanen):
-- "tanda tangan" riwayat = id match + skor + id pemain tiap tim. Stub menyimpan semua ini, jadi arsip yang benar HARUS punya tanda tangan sama persis.
create or replace function pg_temp.sm_hist_sig(h jsonb) returns jsonb language sql immutable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', m->>'id', 'a', m->'scoreA', 'b', m->'scoreB',
           'ta', (select coalesce(jsonb_agg(p->>'id'), '[]'::jsonb) from jsonb_array_elements(coalesce(m->'teamA','[]'::jsonb)) p),
           'tb', (select coalesce(jsonb_agg(p->>'id'), '[]'::jsonb) from jsonb_array_elements(coalesce(m->'teamB','[]'::jsonb)) p))
         order by o), '[]'::jsonb)
  from jsonb_array_elements(coalesce(h,'[]'::jsonb)) with ordinality as x(m, o)
$f$;

-- Catat urutan & jumlah event SEBELUM pemulihan untuk dicocokkan sesudahnya.
create temp table sm_rb_before on commit drop as
  select t.ord, t.e->>'id' as id, (t.e->>'archived')::boolean is true as was_stub,
         jsonb_array_length(coalesce(t.e->'snapshot'->'matchesHistory','[]'::jsonb)) as n_hist
    from public.sport_manager_state s, jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') with ordinality as t(e, ord)
   where s.id = 1;

-- 1) PEMERIKSAAN PRA-SYARAT. Gagal => exception => seluruh transaksi batal => tabel TIDAK di-drop.
do $$
declare
  v_events jsonb;
  v_missing text;
  v_bad     text;
  v_short   text;
  v_meta    text;
  v_sig     text;
  v_self    text;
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

  -- (a) arsip harus PENUH (bukan stub lain), berisi kehadiran, dan identitasnya cocok dengan stub (id/nama/mode/status/updatedAt).
  select string_agg(t.e->>'id', ', ') into v_self
    from jsonb_array_elements(v_events) t(e)
    join public.sm_event_archive a on a.event_id = t.e->>'id'
   where (t.e->>'archived')::boolean is true
     and ( (a.data->>'archived')::boolean is true
        or jsonb_typeof(a.data->'attendance') is distinct from 'object'
        or jsonb_typeof(a.data->'snapshot'->'matchesHistory') is distinct from 'array' );
  if v_self is not null then
    raise exception 'ROLLBACK DIBATALKAN: arsip bukan salinan PENUH (berupa stub / tanpa kehadiran / tanpa riwayat) untuk event: %. Tabel arsip TIDAK dihapus.', v_self;
  end if;
  select string_agg(t.e->>'id', ', ') into v_meta
    from jsonb_array_elements(v_events) t(e)
    join public.sm_event_archive a on a.event_id = t.e->>'id'
   where (t.e->>'archived')::boolean is true
     and ( a.data->>'id' is distinct from t.e->>'id'
        or a.data->>'name' is distinct from t.e->>'name'
        or a.data->>'mode' is distinct from t.e->>'mode'
        or a.data->>'status' is distinct from t.e->>'status'
        or (t.e ? 'updatedAt' and a.data->>'updatedAt' is distinct from t.e->>'updatedAt') );
  if v_meta is not null then
    raise exception 'ROLLBACK DIBATALKAN: identitas arsip (id/nama/mode/status/updatedAt) TIDAK cocok dengan stub untuk event: %. Tabel arsip TIDAK dihapus.', v_meta;
  end if;

  -- (b) riwayat arsip harus IDENTIK dengan riwayat stub (jumlah, urutan, id match, skor, id pemain tiap tim) — bukan sekadar "tidak lebih pendek".
  select string_agg(t.e->>'id', ', ') into v_sig
    from jsonb_array_elements(v_events) t(e)
    join public.sm_event_archive a on a.event_id = t.e->>'id'
   where (t.e->>'archived')::boolean is true
     and pg_temp.sm_hist_sig(a.data->'snapshot'->'matchesHistory') is distinct from pg_temp.sm_hist_sig(t.e->'snapshot'->'matchesHistory');
  if v_sig is not null then
    raise exception 'ROLLBACK DIBATALKAN: riwayat arsip TIDAK identik dengan stub (id/skor/pemain berbeda) untuk event: %. Tabel arsip TIDAK dihapus.', v_sig;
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

-- 3b) Urutan & id event harus sama dengan sebelum pemulihan; riwayat event yang dipulihkan harus sama panjang dengan stub-nya
--     dan tiap event harus punya kehadiran. Gagal => batal.
do $$
declare v_diff text;
begin
  select string_agg(coalesce(b.id, a.id), ', ') into v_diff
    from sm_rb_before b
    full join (select t.ord, t.e->>'id' as id,
                      jsonb_array_length(coalesce(t.e->'snapshot'->'matchesHistory','[]'::jsonb)) as n_hist,
                      jsonb_typeof(t.e->'attendance') as att
                 from public.sport_manager_state s, jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') with ordinality as t(e, ord)
                where s.id = 1) a on a.ord = b.ord
   where b.id is distinct from a.id
      or a.n_hist is distinct from b.n_hist
      or (b.was_stub and a.att is distinct from 'object');
  if v_diff is not null then
    raise exception 'ROLLBACK DIBATALKAN: hasil pemulihan tidak cocok dengan keadaan sebelumnya (urutan/id/riwayat/kehadiran) untuk event: %. Tabel arsip TIDAK dihapus.', v_diff;
  end if;
end $$;

-- 4) Baru sekarang tabel dihapus (data penuh sudah ada di baris utama).
drop table if exists public.sm_event_archive;
commit;
