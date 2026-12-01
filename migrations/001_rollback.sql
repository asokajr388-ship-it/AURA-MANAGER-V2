-- ROLLBACK untuk 001_idempotent_court_apply.sql  (untuk DIREVIEW; belum dijalankan di mana pun selain database uji)
-- Mengembalikan fungsi ke versi sebelum Tahap 1 (disalin dari definisi Production per 2026-11-30).
-- Aman dijalankan kapan saja: klien baru otomatis kembali ke mode lama (tanpa p_op_id) bila fungsi 6-parameter tidak ada.
-- TIDAK menghapus data skor. Tabel sm_court_op sengaja TIDAK di-drop di langkah ini (lihat langkah opsional di bawah).

begin;

-- 1) Hapus versi baru (6 parameter)
drop function if exists public.sm_court_apply(text, text, integer, text, integer, text);

-- 2) Pulihkan versi lama (5 parameter) -- identik dengan Production sebelum migrasi
create or replace function public.sm_court_apply(p_match_id text, p_team text, p_idx integer, p_type text, p_delta integer)
 returns sm_court_score
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r public.sm_court_score;
  k text := p_team || '.' || p_idx::text;
  cur jsonb; pp int; oo int; ff int;
  d int := case when p_delta < 0 then -1 else 1 end;
  ds_a int := 0; ds_b int := 0;
  sv jsonb; w text; rr jsonb; h jsonb; n int;
begin
  if (auth.jwt() ->> 'email') is distinct from 'aurasportsclub@aura-manager.app' then
    raise exception 'tidak diizinkan';
  end if;
  if p_team not in ('teamA','teamB') or p_type not in ('point','out','fault','error') then
    raise exception 'parameter tidak valid';
  end if;
  insert into public.sm_court_score (match_id) values (p_match_id) on conflict (match_id) do nothing;
  select * into r from public.sm_court_score where match_id = p_match_id for update;

  cur := coalesce(r.players -> k, '{"p":0,"o":0,"f":0}'::jsonb);
  pp := coalesce((cur->>'p')::int,0); oo := coalesce((cur->>'o')::int,0); ff := coalesce((cur->>'f')::int,0);

  if p_type = 'point' then
    if d < 0 and pp <= 0 then return r; end if;
    pp := greatest(0, pp + d);
    if p_team = 'teamA' then ds_a := d; else ds_b := d; end if;
  elsif p_type = 'out' then
    if d < 0 and oo <= 0 then return r; end if;
    oo := greatest(0, oo + d);
    if p_team = 'teamA' then ds_b := d; else ds_a := d; end if;
  elsif p_type = 'fault' then
    if d < 0 and ff <= 0 then return r; end if;
    ff := greatest(0, ff + d);
    if p_team = 'teamA' then ds_b := d; else ds_a := d; end if;
  else
    if d < 0 and (oo + ff) <= 0 then return r; end if;
    if d > 0 then oo := oo + 1;
    elsif oo > 0 then oo := oo - 1;
    else ff := greatest(0, ff - 1); end if;
    if p_team = 'teamA' then ds_b := d; else ds_a := d; end if;
  end if;

  sv := r.serve;
  if sv is not null and coalesce((sv->>'on')::boolean,false) then
    if ds_a > 0 or ds_b > 0 then
      w := case when ds_a > 0 then 'A' else 'B' end;
      h := coalesce(sv->'h','[]'::jsonb) || jsonb_build_array(jsonb_build_object('st',sv->>'st','r',sv->'r','w',w));
      if jsonb_array_length(h) > 80 then h := h - 0; end if;
      rr := sv->'r';
      if sv->>'st' = w then
        rr := jsonb_set(rr, array[w], to_jsonb(1 - coalesce((rr->>w)::int,0)));
      end if;
      sv := jsonb_build_object('on',true,'st',w,'r',rr,'h',h);
    elsif ds_a < 0 or ds_b < 0 then
      w := case when ds_a < 0 then 'A' else 'B' end;
      h := coalesce(sv->'h','[]'::jsonb);
      n := jsonb_array_length(h);
      if n > 0 and (h->(n-1))->>'w' = w then
        sv := jsonb_build_object('on',true,'st',(h->(n-1))->>'st','r',(h->(n-1))->'r','h',h - (n-1));
      end if;
    end if;
  end if;

  update public.sm_court_score
     set score_a = greatest(0, score_a + ds_a),
         score_b = greatest(0, score_b + ds_b),
         players = jsonb_set(players, array[k], jsonb_build_object('p',pp,'o',oo,'f',ff), true),
         serve = sv,
         updated_at = now()
   where match_id = p_match_id
   returning * into r;
  return r;
end;
$function$;

-- 3) Pulihkan sm_court_clear lama (tanpa pembersihan sm_court_op)
create or replace function public.sm_court_clear(p_match_id text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if (auth.jwt() ->> 'email') is distinct from 'aurasportsclub@aura-manager.app' then
    raise exception 'tidak diizinkan';
  end if;
  delete from public.sm_court_score where match_id = p_match_id;
end;
$function$;

commit;

-- Langkah OPSIONAL (hanya jika Anda ingin membersihkan sepenuhnya; menghapus tabel catatan id, bukan data pertandingan):
--   drop table if exists public.sm_court_op;
