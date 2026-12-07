-- SEED SINTETIS STAGING (dibangkitkan di dalam database; setara tests/browser/fixture.js: 24 member, 3 event lama selesai x 60 match, 1 event berjalan, 6 lapangan).
-- JANGAN dijalankan di Production. Menimpa baris state id=1 dan mengosongkan skor/arsip.
do $seed$
declare
  n int := 24; courts int := 6; old_ev int := 3; per_old int := 60;
  players jsonb; att jsonb; stats jsonb; rot jsonb; events jsonb := '[]'; ev jsonb; hist jsonb; base timestamptz; i int; seq int := 0;
begin
  select jsonb_agg(jsonb_build_object('id','p'||(g+1),'name','Pemain '||chr(65+(g%26)),'gender',case when g%2=1 then 'F' else 'M' end,
    'level',(array[1,2,3,4])[g%4+1],'status','active','deposit',0,'birthDate','1995-01-01',
    'stats','{"played":0,"wins":0,"points":0,"out":0,"fault":0,"errors":0}'::jsonb,
    'careerStats','{"played":0,"wins":0,"points":0,"out":0,"fault":0,"errors":0}'::jsonb,'lastPartners','[]'::jsonb,'lastOpponents','[]'::jsonb) order by g)
    into players from generate_series(0,n-1) as gg(g);
  select jsonb_object_agg(p->>'id', true) into att from jsonb_array_elements(players) p;
  select jsonb_object_agg(p->>'id','{"played":0,"wins":0,"points":0,"out":0,"fault":0,"errors":0}'::jsonb) into stats from jsonb_array_elements(players) p;
  select jsonb_object_agg(p->>'id','{"lastPartners":[],"lastOpponents":[]}'::jsonb) into rot from jsonb_array_elements(players) p;
  for i in 0..old_ev loop
    base := make_timestamptz(2026,1,1+i*7,10,0,0,'UTC');
    hist := '[]';
    if i < old_ev then
      select jsonb_agg(jsonb_build_object('id','hevt-'||i||'_'||(seq+k),'round',1+(k%4),'courtName','Lapangan '||(1+(k%courts)),'scoreA',21,'scoreB',(k*3)%19,'time',600+k*7,
        'finishedAt',to_char((base + k*interval '10 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS".000Z"'),
        'teamA',(select jsonb_agg((players->((k*2+j)%n)) || jsonb_build_object('matchPoints',5+j+(k%4),'matchOuts',k%3,'matchFaults',(k+j)%2) order by j) from generate_series(0,1) as gj(j)),
        'teamB',(select jsonb_agg((players->((k*2+j+2)%n)) || jsonb_build_object('matchPoints',5+j+(k%4),'matchOuts',k%3,'matchFaults',(k+j)%2) order by j) from generate_series(0,1) as gj(j))) order by k)
        into hist from generate_series(0,per_old-1) as gk(k);
      seq := seq + per_old;
    end if;
    ev := jsonb_build_object('id','evt-'||i,'name','Latihan Minggu '||(i+1),'date',to_char(base at time zone 'UTC','YYYY-MM-DD'),'mode','match',
      'status',case when i<old_ev then 'finished' else 'ongoing' end,'attendance',att,
      'createdAt',to_char(base at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS".000Z"'),
      'updatedAt',to_char((base + interval '3 hours') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS".000Z"'),
      'snapshot',jsonb_build_object('playerStats',stats,'rotation',rot,'attendance',att,'roundMixPreview','[]'::jsonb,'activeMatches','[]'::jsonb,'rrTeams','[]'::jsonb,
        'rrMatches','[]'::jsonb,'rrSettings',jsonb_build_object('totalCourts',courts,'teamSize',2),'rrPhase','setup','rrBracket','[]'::jsonb,'matchesHistory',hist));
    if i = old_ev then ev := ev || '{"name":"Sesi Aktif","updatedAt":"2026-06-01T00:00:00.000Z"}'::jsonb; end if;
    events := events || jsonb_build_array(ev);
  end loop;
  delete from public.sm_court_score; delete from public.sm_event_archive;
  update public.sm_write_lock set holder = null, expires_at = 'epoch';
  insert into public.sport_manager_state(id) values (1) on conflict (id) do nothing;
  update public.sport_manager_state set players = players_v, matches_history='[]', active_matches='[]', finance_transactions='[]', finance_settings='{"payPerPlay":0}',
    rr_teams='[]', rr_matches='[]', rr_bracket='[]', rr_phase='setup',
    rr_settings = jsonb_build_object('totalCourts',courts,'teamSize',2,'__eventRegistry',jsonb_build_object('activeEventId','evt-'||old_ev,'events',events,'picAssignments','{"hostwasitIds":[]}'::jsonb)),
    updated_at = now()
  from (select players as players_v) s where id = 1;
end $seed$;
