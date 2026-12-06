-- ============================================================================================
-- MIGRASI 002b - RIWAYAT/BACKUP TABEL ARSIP (UNTUK REVIEW; BELUM DITERAPKAN KE SUPABASE MANA PUN selain DB uji lokal).
-- Prasyarat: 002_event_archive.sql. Murni TAMBAHAN, idempotent.
--
-- MASALAH: trigger riwayat yang ada (sport_manager_state_history) hanya menyalin baris state. Begitu event diarsipkan, isi
-- penuhnya hidup di sm_event_archive yang TIDAK tercakup trigger itu; menghapus/menimpa baris arsip = data event hilang.
-- SOLUSI: trigger BEFORE UPDATE/DELETE menyalin baris lama ke sm_event_archive_history (hanya bila isi benar-benar berubah,
-- jadi upsert ulang yang identik tidak menambah baris). Klien tidak bisa menulis/menghapus riwayat (hanya SELECT).
-- Pemulihan: fungsi khusus operator (BUKAN untuk klien) di bawah; prosedur lengkap di docs/ARSIP_BACKUP_RESTORE.md.
-- ============================================================================================
create table if not exists public.sm_event_archive_history (
  id          bigserial primary key,
  event_id    text        not null,
  op          text        not null check (op in ('UPDATE','DELETE')),
  data        jsonb       not null,            -- isi arsip SEBELUM diubah/dihapus
  archived_at timestamptz,                     -- archived_at baris lama
  changed_at  timestamptz not null default now()
);
create index if not exists sm_event_archive_history_event_idx on public.sm_event_archive_history (event_id, id desc);
alter table public.sm_event_archive_history enable row level security;
drop policy if exists "sm_event_archive_history_read" on public.sm_event_archive_history;
create policy "sm_event_archive_history_read" on public.sm_event_archive_history
  for select to authenticated
  using ((auth.jwt() ->> 'email'::text) = 'aurasportsclub@aura-manager.app'::text);
-- Klien hanya boleh MEMBACA riwayat. (Pengetatan terhadap default ACL Supabase; tidak memengaruhi aplikasi.)
revoke insert, update, delete, truncate, references, trigger on public.sm_event_archive_history from anon, authenticated;
revoke all on public.sm_event_archive_history from anon;
revoke all on sequence public.sm_event_archive_history_id_seq from anon, authenticated;

create or replace function public.sm_event_archive_hist_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if old.data is not distinct from new.data then return new; end if;     -- upsert identik: tidak perlu riwayat
    insert into public.sm_event_archive_history(event_id, op, data, archived_at) values (old.event_id, 'UPDATE', old.data, old.archived_at);
    return new;
  end if;
  insert into public.sm_event_archive_history(event_id, op, data, archived_at) values (old.event_id, 'DELETE', old.data, old.archived_at);
  return old;
end $$;
revoke all on function public.sm_event_archive_hist_trg() from public, anon, authenticated;
drop trigger if exists sm_event_archive_hist on public.sm_event_archive;
create trigger sm_event_archive_hist before update or delete on public.sm_event_archive
  for each row execute function public.sm_event_archive_hist_trg();

-- ---- Fungsi PEMULIHAN (hanya operator/service_role/postgres; dicabut dari klien) ----
-- 1) kembalikan baris arsip dari riwayat (versi terbaru, atau p_history_id tertentu). Mengembalikan jumlah baris dipulihkan (0/1).
create or replace function public.sm_event_archive_restore(p_event_id text, p_history_id bigint default null) returns int
language plpgsql security definer set search_path = public as $$
declare h public.sm_event_archive_history;
begin
  select * into h from public.sm_event_archive_history
   where event_id = p_event_id and (p_history_id is null or id = p_history_id) order by id desc limit 1;
  if not found then return 0; end if;
  insert into public.sm_event_archive(event_id, data, archived_at) values (h.event_id, h.data, coalesce(h.archived_at, now()))
  on conflict (event_id) do update set data = excluded.data, archived_at = excluded.archived_at;
  return 1;
end $$;
-- 2) pulihkan event yang DIHAPUS (hilang dari registry) sebagai event PENUH berstatus selesai. Tidak menimpa event yang masih ada.
--    Baris state dikunci dan updated_at dinaikkan pasti, jadi HP yang sedang menyimpan ditolak CAS lalu merge (tidak menimpa).
create or replace function public.sm_event_restore_deleted(p_event_id text, p_history_id bigint default null) returns int
language plpgsql security definer set search_path = public as $$
declare h public.sm_event_archive_history; a public.sm_event_archive; v_data jsonb; v_events jsonb;
begin
  perform 1 from public.sport_manager_state where id = 1 for update;
  select rr_settings->'__eventRegistry'->'events' into v_events from public.sport_manager_state where id = 1;
  if exists (select 1 from jsonb_array_elements(v_events) t(e) where t.e->>'id' = p_event_id) then
    raise exception 'event % masih ada di registry; tidak dipulihkan (hapus/ubah manual bila memang perlu)', p_event_id;
  end if;
  select * into a from public.sm_event_archive where event_id = p_event_id;
  if found then v_data := a.data;
  else
    select * into h from public.sm_event_archive_history where event_id = p_event_id and (p_history_id is null or id = p_history_id) order by id desc limit 1;
    if not found then return 0; end if;
    v_data := h.data;
  end if;
  v_data := (v_data - 'archived' - '_hydrated') || jsonb_build_object('status', 'finished');
  update public.sport_manager_state s
     set rr_settings = jsonb_set(s.rr_settings, '{__eventRegistry,events}', coalesce(s.rr_settings->'__eventRegistry'->'events', '[]'::jsonb) || jsonb_build_array(v_data), true),
         updated_at = greatest(clock_timestamp(), s.updated_at + interval '1 microsecond')
   where s.id = 1;
  return 1;
end $$;
revoke all on function public.sm_event_archive_restore(text, bigint) from public, anon, authenticated;
revoke all on function public.sm_event_restore_deleted(text, bigint) from public, anon, authenticated;
grant execute on function public.sm_event_archive_restore(text, bigint) to service_role;
grant execute on function public.sm_event_restore_deleted(text, bigint) to service_role;
