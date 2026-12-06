-- PEMERIKSAAN SEBELUM ROLLBACK 002 (READ-ONLY, tidak mengubah apa pun). Semua angka "BERMASALAH" harus 0 sebelum rollback.
-- (Pemeriksaan penuh riwayat per match/skor/pemain ada di 002_rollback.sql dan dijalankan di dalam transaksi sebelum DROP TABLE.)
select
  (select count(*) from jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e) where (t.e->>'archived')::boolean is true)                       as stub_di_baris_utama,
  (select count(*) from jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e)
     where (t.e->>'archived')::boolean is true
       and not exists (select 1 from public.sm_event_archive a where a.event_id = t.e->>'id'))                                                                 as stub_tanpa_arsip_BERMASALAH,
  (select count(*) from jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e)
     join public.sm_event_archive a on a.event_id = t.e->>'id'
     where (t.e->>'archived')::boolean is true
       and jsonb_array_length(coalesce(a.data->'snapshot'->'matchesHistory','[]'::jsonb)) < jsonb_array_length(coalesce(t.e->'snapshot'->'matchesHistory','[]'::jsonb))) as arsip_lebih_sedikit_dari_stub_BERMASALAH,
  (select count(*) from jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e)
     join public.sm_event_archive a on a.event_id = t.e->>'id'
     where (t.e->>'archived')::boolean is true
       and ( (a.data->>'archived')::boolean is true
          or jsonb_typeof(a.data->'attendance') is distinct from 'object'
          or jsonb_typeof(a.data->'snapshot'->'matchesHistory') is distinct from 'array'
          or a.data->>'id' is distinct from t.e->>'id' or a.data->>'name' is distinct from t.e->>'name'
          or a.data->>'mode' is distinct from t.e->>'mode' or a.data->>'status' is distinct from t.e->>'status'
          or jsonb_array_length(coalesce(a.data->'snapshot'->'matchesHistory','[]'::jsonb)) <> jsonb_array_length(coalesce(t.e->'snapshot'->'matchesHistory','[]'::jsonb)) )) as arsip_bukan_salinan_penuh_atau_beda_BERMASALAH,
  (select count(*) from public.sm_event_archive)                                                                                                            as baris_arsip_total
from public.sport_manager_state s where s.id = 1;
