-- PEMERIKSAAN SEBELUM ROLLBACK 002 (READ-ONLY, tidak mengubah apa pun). Semua angka "bermasalah" harus 0 sebelum rollback.
select
  (select count(*) from jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e) where (t.e->>'archived')::boolean is true)                       as stub_di_baris_utama,
  (select count(*) from jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e)
     where (t.e->>'archived')::boolean is true
       and not exists (select 1 from public.sm_event_archive a where a.event_id = t.e->>'id'))                                                                 as stub_tanpa_arsip_BERMASALAH,
  (select count(*) from jsonb_array_elements(s.rr_settings->'__eventRegistry'->'events') t(e)
     join public.sm_event_archive a on a.event_id = t.e->>'id'
     where (t.e->>'archived')::boolean is true
       and jsonb_array_length(coalesce(a.data->'snapshot'->'matchesHistory','[]'::jsonb)) < jsonb_array_length(coalesce(t.e->'snapshot'->'matchesHistory','[]'::jsonb))) as arsip_lebih_sedikit_dari_stub_BERMASALAH,
  (select count(*) from public.sm_event_archive)                                                                                                            as baris_arsip_total
from public.sport_manager_state s where s.id = 1;
