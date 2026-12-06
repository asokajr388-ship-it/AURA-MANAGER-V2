-- VERIFIKASI DATABASE SETELAH SETIAP RONDE (READ-ONLY; hanya SELECT). Jalankan di SQL editor project STAGING (bukan Production).
-- Cara baca: bagian A = ringkasan (catat tiap ronde). Bagian B = pemeriksaan: SEMUA harus mengembalikan 0 baris / angka 0.
-- Ganti nilai :active_event bila event aktif bukan yang tertulis (default: activeEventId di registry).

-- ===== A. RINGKASAN (catat di lembar uji) =====
select now() as waktu_cek, s.updated_at as state_updated_at,
       pg_column_size(s.rr_settings) as ukuran_rr_settings_byte,
       jsonb_array_length(s.rr_settings->'__eventRegistry'->'events') as jumlah_event,
       (select count(*) from jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e) where (t.e->>'archived')::boolean is true) as jumlah_stub,
       (select count(*) from public.sm_event_archive) as baris_arsip,
       (select coalesce(sum(pg_column_size(data)),0) from public.sm_event_archive) as ukuran_arsip_byte,
       (select count(*) from public.sm_event_archive_history) as baris_riwayat_arsip,
       jsonb_array_length(s.players::jsonb) as jumlah_member,
       s.rr_settings->'__eventRegistry'->>'activeEventId' as event_aktif
  from public.sport_manager_state s where s.id = 1;

-- Daftar event: id, status, stub?, jumlah match di baris utama, jumlah match di arsip
select t.e->>'id' as event_id, t.e->>'name' as nama, t.e->>'status' as status, coalesce((t.e->>'archived')::boolean,false) as stub,
       jsonb_array_length(coalesce(t.e->'snapshot'->'matchesHistory','[]'::jsonb)) as match_di_baris_utama,
       jsonb_array_length(coalesce(a.data->'snapshot'->'matchesHistory','[]'::jsonb)) as match_di_arsip
  from public.sport_manager_state s, jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') with ordinality t(e, o)
  left join public.sm_event_archive a on a.event_id = t.e->>'id'
 where s.id = 1 order by t.o;

-- ===== B. PEMERIKSAAN (harus kosong / 0) =====
-- B1 stub tanpa arsip (data event hilang!)
select t.e->>'id' as B1_stub_tanpa_arsip
  from public.sport_manager_state s, jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e)
 where s.id = 1 and (t.e->>'archived')::boolean is true and not exists (select 1 from public.sm_event_archive a where a.event_id = t.e->>'id');

-- B2 arsip tidak identik dengan stub (id match / skor / pemain berbeda) atau bukan salinan penuh
create or replace function pg_temp.sig(h jsonb) returns jsonb language sql immutable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', m->>'id','a', m->'scoreA','b', m->'scoreB',
     'ta',(select coalesce(jsonb_agg(p->>'id'),'[]'::jsonb) from jsonb_array_elements(coalesce(m->'teamA','[]'::jsonb)) p),
     'tb',(select coalesce(jsonb_agg(p->>'id'),'[]'::jsonb) from jsonb_array_elements(coalesce(m->'teamB','[]'::jsonb)) p)) order by o),'[]'::jsonb)
  from jsonb_array_elements(coalesce(h,'[]'::jsonb)) with ordinality x(m,o) $f$;
select t.e->>'id' as B2_arsip_beda_dengan_stub
  from public.sport_manager_state s, jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e)
  join public.sm_event_archive a on a.event_id = t.e->>'id'
 where s.id = 1 and (t.e->>'archived')::boolean is true
   and ( pg_temp.sig(a.data->'snapshot'->'matchesHistory') is distinct from pg_temp.sig(t.e->'snapshot'->'matchesHistory')
      or jsonb_typeof(a.data->'attendance') is distinct from 'object' or (a.data->>'archived')::boolean is true
      or a.data->>'name' is distinct from t.e->>'name' or a.data->>'status' is distinct from t.e->>'status' );

-- B3 event ganda di registry
select t.e->>'id' as B3_event_id_ganda, count(*) from public.sport_manager_state s, jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e)
 where s.id = 1 group by 1 having count(*) > 1;

-- B4 match selesai tercatat lebih dari sekali di event aktif
select m->>'id' as B4_match_ganda_di_riwayat, count(*)
  from public.sport_manager_state s, jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e), jsonb_array_elements(coalesce(t.e->'snapshot'->'matchesHistory','[]'::jsonb)) m
 where s.id = 1 and t.e->>'id' = s.rr_settings->'__eventRegistry'->>'activeEventId' group by 1 having count(*) > 1;

-- B5 member dengan id ganda di Data Member
select p->>'id' as B5_member_id_ganda, count(*) from public.sport_manager_state s, jsonb_array_elements(s.players::jsonb) p where s.id = 1 group by 1 having count(*) > 1;

-- B6 match aktif: satu lapangan lebih dari satu match, atau pemain yang sama main di dua match
select m->>'courtName' as B6_lapangan_ganda, count(*) from public.sport_manager_state s, jsonb_array_elements(s.active_matches::jsonb) m where s.id = 1 group by 1 having count(*) > 1;
select p->>'id' as B6_pemain_di_dua_match, count(*)
  from public.sport_manager_state s, jsonb_array_elements(s.active_matches::jsonb) m, jsonb_array_elements(coalesce(m->'teamA','[]'::jsonb) || coalesce(m->'teamB','[]'::jsonb)) p
 where s.id = 1 group by 1 having count(*) > 1;

-- B7 statistik 'played' pemain tidak sama dengan jumlah kemunculan di riwayat event aktif (periksa hanya bila event aktif baru dimulai hari ini)
with hist as (
  select p->>'id' as pid, count(*) as n
    from public.sport_manager_state s, jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e),
         jsonb_array_elements(coalesce(t.e->'snapshot'->'matchesHistory','[]'::jsonb)) m,
         jsonb_array_elements(coalesce(m->'teamA','[]'::jsonb) || coalesce(m->'teamB','[]'::jsonb)) p
   where s.id = 1 and t.e->>'id' = s.rr_settings->'__eventRegistry'->>'activeEventId' group by 1)
select pl->>'id' as B7_member, (pl->'stats'->>'played')::int as played_di_stats, coalesce(h.n,0) as muncul_di_riwayat
  from public.sport_manager_state s, jsonb_array_elements(s.players::jsonb) pl left join hist h on h.pid = pl->>'id'
 where s.id = 1 and coalesce((pl->'stats'->>'played')::int,0) <> coalesce(h.n,0);

-- B8 lock tulis: tidak boleh macet (holder terisi dan sudah kedaluwarsa lama = pemegang mati; catat bila berulang)
select * from public.sm_write_lock;

-- B9 operasi skor ganda (idempotensi Tahap 1): operation_id yang tercatat dua kali tidak boleh ada
select op_id as B9_op_ganda, count(*) from public.sm_court_op group by 1 having count(*) > 1;
