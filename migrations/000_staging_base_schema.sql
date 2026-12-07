-- BASE SCHEMA STAGING = salinan struktur Production (dibaca read-only dari katalog 7 Des 2026). HANYA untuk Supabase STAGING baru yang kosong.
create table public.sport_manager_state (
  id smallint primary key default 1 check (id = 1),
  players jsonb not null default '[]'::jsonb,
  matches_history jsonb not null default '[]'::jsonb,
  active_matches jsonb not null default '[]'::jsonb,
  finance_transactions jsonb not null default '[]'::jsonb,
  finance_settings jsonb not null default '{"payPerPlay": 0}'::jsonb,
  updated_at timestamptz not null default now(),
  rr_teams jsonb default '[]'::jsonb,
  rr_matches jsonb default '[]'::jsonb,
  rr_settings jsonb default '{"totalCourts": 2, "qualifyCount": 4}'::jsonb,
  rr_phase text default 'setup',
  rr_bracket jsonb default '[]'::jsonb
);
create table public.sport_manager_state_history (
  history_id bigint generated always as identity primary key,
  state_id bigint, snapshot jsonb, captured_at timestamptz default now(),
  operation text default 'UPDATE', changed_by uuid default auth.uid()
);
comment on table public.sport_manager_state_history is 'Snapshot otomatis sport_manager_state sebelum update, untuk pemulihan data.';
create table public.sm_write_lock (
  id smallint primary key default 1 check (id = 1),
  holder text,
  expires_at timestamptz not null default '1970-01-01 00:00:00+00'
);
create table public.sm_court_score (
  match_id text primary key,
  score_a integer not null default 0, score_b integer not null default 0,
  players jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  serve jsonb
);
alter table public.sm_court_score replica identity full;
alter table public.sport_manager_state enable row level security;
alter table public.sport_manager_state_history enable row level security;
alter table public.sm_write_lock enable row level security;
alter table public.sm_court_score enable row level security;
create policy "v2 baca state akun bersama" on public.sport_manager_state for select to authenticated using ((auth.jwt() ->> 'email') = 'aurasportsclub@aura-manager.app');
create policy "v2 update state akun bersama" on public.sport_manager_state for update to authenticated using ((auth.jwt() ->> 'email') = 'aurasportsclub@aura-manager.app') with check ((auth.jwt() ->> 'email') = 'aurasportsclub@aura-manager.app');
create policy sm_court_score_shared_all on public.sm_court_score for all to authenticated using ((auth.jwt() ->> 'email') = 'aurasportsclub@aura-manager.app') with check ((auth.jwt() ->> 'email') = 'aurasportsclub@aura-manager.app');

create or replace function public.sm_court_apply(p_match_id text, p_team text, p_idx integer, p_type text, p_delta integer)
 returns sm_court_score language plpgsql security definer set search_path to '' as $function$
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

  -- pelacak servis (hanya kalau sudah diaktifkan lewat sm_court_serve_set)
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

create or replace function public.sm_court_clear(p_match_id text) returns void language plpgsql security definer set search_path to '' as $function$
begin
  if (auth.jwt() ->> 'email') is distinct from 'aurasportsclub@aura-manager.app' then raise exception 'tidak diizinkan'; end if;
  delete from public.sm_court_score where match_id = p_match_id;
end;
$function$;

create or replace function public.sm_court_seed(p_match_id text, p_a integer, p_b integer, p_players jsonb) returns sm_court_score language plpgsql security definer set search_path to '' as $function$
declare r public.sm_court_score;
begin
  if (auth.jwt() ->> 'email') is distinct from 'aurasportsclub@aura-manager.app' then raise exception 'tidak diizinkan'; end if;
  insert into public.sm_court_score (match_id, score_a, score_b, players)
  values (p_match_id, greatest(0,p_a), greatest(0,p_b), coalesce(p_players,'{}'::jsonb))
  on conflict (match_id) do nothing;
  select * into r from public.sm_court_score where match_id = p_match_id;
  return r;
end;
$function$;

create or replace function public.sm_court_serve_set(p_match_id text, p_st text, p_idx integer) returns sm_court_score language plpgsql security definer set search_path to '' as $function$
declare r public.sm_court_score; sc int; ridx int; rr jsonb;
begin
  if (auth.jwt() ->> 'email') is distinct from 'aurasportsclub@aura-manager.app' then raise exception 'tidak diizinkan'; end if;
  if p_st not in ('A','B') or p_idx not in (0,1) then raise exception 'parameter tidak valid'; end if;
  insert into public.sm_court_score (match_id) values (p_match_id) on conflict (match_id) do nothing;
  select * into r from public.sm_court_score where match_id = p_match_id for update;
  sc := case when p_st = 'A' then r.score_a else r.score_b end;
  ridx := case when sc % 2 = 0 then p_idx else 1 - p_idx end;
  rr := jsonb_set('{"A":0,"B":0}'::jsonb, array[p_st], to_jsonb(ridx));
  update public.sm_court_score
     set serve = jsonb_build_object('on',true,'st',p_st,'r',rr,'h','[]'::jsonb), updated_at = now()
   where match_id = p_match_id returning * into r;
  return r;
end;
$function$;

create or replace function public.sm_court_set(p_match_id text, p_a integer, p_b integer) returns sm_court_score language plpgsql security definer set search_path to '' as $function$
declare r public.sm_court_score;
begin
  if (auth.jwt() ->> 'email') is distinct from 'aurasportsclub@aura-manager.app' then raise exception 'tidak diizinkan'; end if;
  insert into public.sm_court_score (match_id, score_a, score_b)
  values (p_match_id, greatest(0,p_a), greatest(0,p_b))
  on conflict (match_id) do update
    set score_a = greatest(0,p_a), score_b = greatest(0,p_b), serve = null, updated_at = now()
  returning * into r;
  return r;
end;
$function$;

create or replace function public.sm_lock_acquire(p_holder text, p_ttl_ms integer default 8000) returns boolean language plpgsql security definer set search_path to '' as $function$
begin
    if (auth.jwt() ->> 'email') is distinct from 'aurasportsclub@aura-manager.app' then raise exception 'tidak diizinkan'; end if;
    update public.sm_write_lock
       set holder = p_holder,
           expires_at = clock_timestamp() + make_interval(secs => greatest(p_ttl_ms, 500) / 1000.0)
     where id = 1
       and (holder is null or holder = p_holder or expires_at <= clock_timestamp());
    return found;
end;
$function$;

create or replace function public.sm_lock_release(p_holder text) returns void language plpgsql security definer set search_path to '' as $function$
begin
    if (auth.jwt() ->> 'email') is distinct from 'aurasportsclub@aura-manager.app' then raise exception 'tidak diizinkan'; end if;
    update public.sm_write_lock set holder = null, expires_at = 'epoch' where id = 1 and holder = p_holder;
end;
$function$;

create or replace function public.sport_manager_state_snapshot() returns trigger language plpgsql security definer set search_path to '' as $function$
begin
    if not exists (select 1 from public.sport_manager_state_history where state_id = old.id and captured_at > now() - interval '5 minutes') then
        insert into public.sport_manager_state_history (state_id, snapshot) values (old.id, to_jsonb(old));
        delete from public.sport_manager_state_history
        where state_id = old.id and history_id not in (select history_id from public.sport_manager_state_history where state_id = old.id order by history_id desc limit 100);
    end if;
    return new;
end;
$function$;
create trigger trg_sport_manager_state_snapshot before update on public.sport_manager_state for each row execute function public.sport_manager_state_snapshot();

-- Hak seperti Production
revoke execute on function public.sm_court_apply(text,text,integer,text,integer), public.sm_court_clear(text), public.sm_court_seed(text,integer,integer,jsonb),
  public.sm_court_serve_set(text,text,integer), public.sm_court_set(text,integer,integer), public.sm_lock_acquire(text,integer), public.sm_lock_release(text) from public, anon;
grant execute on function public.sm_court_apply(text,text,integer,text,integer), public.sm_court_clear(text), public.sm_court_seed(text,integer,integer,jsonb),
  public.sm_court_serve_set(text,text,integer), public.sm_court_set(text,integer,integer), public.sm_lock_acquire(text,integer), public.sm_lock_release(text) to authenticated, service_role;

alter publication supabase_realtime add table public.sport_manager_state, public.sm_court_score;
insert into public.sm_write_lock (id) values (1) on conflict do nothing;
