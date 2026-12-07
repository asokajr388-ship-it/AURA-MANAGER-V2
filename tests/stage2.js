// TAHAP 2: uji simpan state bersamaan, CAS (updated_at + retry + merge) TANPA lock vs DENGAN lock.
// Memakai KODE ASLI index.html (performSaveToSupabase_raw, merge3, safeRoundMixMutationCore_raw, safeApplyToServer_raw,
// finishMatch, updateScore, toggleEventAttendance, addEventParticipant, editMatchPlayerName, withServerLock, ...) di dalam vm,
// berbicara ke POSTGRES NYATA (fungsi sm_* + tabel + trigger salinan production) lewat klien Supabase tiruan.
// Env: N (device=lapangan), LOCK=1|0, PROFILE=wifi|seluler|lambat, ROUNDS, SEED, DB, FILE
const fs=require('fs'), vm=require('vm'), {Client}=require('pg');
const N=+process.env.N||6, LOCK=process.env.LOCK!=='0', PROFILE=process.env.PROFILE||'wifi', ROUNDS=+process.env.ROUNDS||2;
const DB=process.env.DB||'st2', FILE=process.env.FILE||'/home/claude/v2-remote/index.html', TARGET=+process.env.TARGET||5;
const PROF={ wifi:{rtt:40,down:6e6,up:2.5e6}, seluler:{rtt:150,down:1e6,up:2.5e5}, lambat:{rtt:400,down:2.5e5,up:6e4} }[PROFILE];
const MIX=process.env.MIX!=='0'; const RAPID=process.env.RAPID==='1', RAPID_GAP=+(process.env.RAPID_GAP||120); const EDIT=process.env.EDIT==='1', SCORE=process.env.SCORE==='1', HANG_MS=+(process.env.HANG_MS||900000); const ARCH=process.env.ARCH==='1'; const PAR=process.env.PAR==='1', STAG=+(process.env.STAG||150), TRACE=process.env.TRACE==='1'; const TL=[]; const NPLAY=9*N, CL=JSON.stringify({email:'aurasportsclub@aura-manager.app'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); const jit=()=>PROF.rtt*(0.6+Math.random()*0.8);
const html=fs.readFileSync(FILE,'utf8');
const src=html.match(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g).map(x=>x.replace(/<\/?script[^>]*>/g,'')).sort((a,b)=>b.length-a.length)[0];
// ---- ekstraksi fungsi + penutupan dependensi otomatis ----
const defs={}; { const re=/^ {4}(?:async\s+)?function\s+(\w+)\s*\(/gm; let m; while((m=re.exec(src))) defs[m[1]]=m.index; }
function grab(name){ const i=defs[name]; let p=src.indexOf('(',i), depth=0; for(;p<src.length;p++){ const c=src[p]; if(c==='(')depth++; else if(c===')'){depth--; if(!depth){p++;break;}} }
  let j=src.indexOf('{',p), d=0; for(;j<src.length;j++){ const c=src[j]; if(c==='{')d++; else if(c==='}'){d--; if(!d){j++;break;}} } return src.slice(i,j).replace(/^ {4}/,''); }
const STUB=/^(init|render|show|open|close|mark|display|toast|flash|beep|vibrate|auraTrack|sound|play|scroll|focus|highlight|animate|confetti)/;
const roots=['cloneJSON','activeEvent','ensureEventAttendance','applyPlayerStatsSnapshot','applyRotationSnapshot','buildGeneratedMatchesForView','refreshNextPreviewsInView','fillEmptyCourtsInView',
 'generateMatches','safeRoundMixMutationCore','safeRoundMixMutation','safeRoundMixMutationCore_raw','safeApplyToServer','safeApplyToServer_raw','flushScoreBatch','queueScoreOp','updateScore','finishMatch','requestRefresh','runRefresh',
 '_sleep','performSaveToSupabase','performSaveToSupabase_raw','withServerLock','saveData','waitForSaveIdle','currentColumnsSnapshot','snapshotCurrentEvent','columnsEqual','merge3','mergeArrById','forceServerCounters',
 'applyMergedColumnsToState','applyServerRow','persistStateOnly','_enqueueWrite','saveDataInner','restoreEvent','toggleEventAttendance','addEventParticipant','editMatchPlayerName','syncRotationAfterPlayerSwap','courtEnqueue','courtDrain','courtNewOpId','courtApplyRpc','courtSeedFor',
 'loadCourtScores','courtScoreOfTeam','courtServeStep','courtServeOf','getEventRegistryFromSettings','rebuildRotationForView','todayISO','ensurePicRegistry','_m3eq','_m3obj','_m3ids','canonJSON','archiveStubOf','slimHistoryEntry','slimHistoryPlayer','compactRegistryForWrite','keepHydrated','hydrateEvent','archiveCandidates','archiveFinishedEvents'];
const have=new Set(), order=[]; (function add(n){ if(have.has(n)||!defs[n]||STUB.test(n)) return; have.add(n); const code=grab(n); order.push(code);
  for(const m of code.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) add(m[1]); })&&0; roots.forEach(function add2(n){ (function add(n){ if(have.has(n)||!defs[n]||STUB.test(n)) return; have.add(n); const code=grab(n); order.push(code); for(const m of code.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) add(m[1]); })(n); });
const fcode=order.join('\n');
// ---- klien Supabase tiruan -> Postgres nyata ----
const LK={acq:0,acqFalse:0,waits:[],holds:[],timeouts:0,steals:0,lostRelease:0,cur:null};
const stats={finishRetry:0,finishFail:0,reads:0,writes:0,casFail:0,notif:0,lockRpc:0,bytesDown:0,bytesUp:0,sameTs:0,maxRow:0}; const violations=[];
let devs=[]; let extraDevs=[]; const AST={upserts:0,upsertBytes:0,hydrates:0,hydrateBytes:0,deletes:0};
const J=['players','matches_history','active_matches','finance_transactions','finance_settings','rr_teams','rr_matches','rr_settings','rr_bracket'];
class Q{ constructor(dev,t){this.dev=dev;this.t=t;this.f=[];this.op='select';}
 upsert(r){this.op='upsert';this.row=r;return this;} delete(){this.op='delete';return this;}
 select(c){ if(this.op==='update') this.ret=c; else this.cols=c||'*'; return this; } update(p){this.op='update';this.patch=p;return this;}
 eq(c,v){this.f.push(['eq',c,v]);return this;} is(c,v){this.f.push(['is',c,v]);return this;} single(){this.one=true;return this;} maybeSingle(){this.one=true;this.maybe=true;return this;}
 then(a,b){return this.run().then(a,b);}
 async run(){ const pg=this.dev.pg;
  if(this.t==='sm_event_archive'){ await sleep(jit()/2);
     if(this.op==='upsert'){ const body=JSON.stringify(this.row.data); AST.upserts++; AST.upsertBytes+=body.length; stats.bytesUp+=body.length; await sleep(body.length/PROF.up*1000);
        await pg.query('insert into sm_event_archive(event_id,data) values($1,$2::jsonb) on conflict (event_id) do update set data=excluded.data, archived_at=now()',[this.row.event_id,body]); await sleep(jit()/2); return {data:null,error:null}; }
     if(this.op==='delete'){ const id=this.f.find(x=>x[1]==='event_id')[2]; AST.deletes++; await pg.query('delete from sm_event_archive where event_id=$1',[id]); await sleep(jit()/2); return {data:null,error:null}; }
     const id=this.f.find(x=>x[1]==='event_id')[2]; const r=await pg.query('select data from sm_event_archive where event_id=$1',[id]); const sz=r.rows[0]?JSON.stringify(r.rows[0]).length:0; AST.hydrates++; AST.hydrateBytes+=sz; stats.bytesDown+=sz; await sleep(jit()/2+sz/PROF.down*1000);
     return {data:r.rows[0]||null,error:null}; }
  if(this.t==='sm_court_score'){ await sleep(jit()/2); let sql='select * from sm_court_score', p=[]; for(const [k,c,v] of this.f){ sql+=(p.length?' and ':' where ')+c+'=$'+(p.push(v)); } const r=await pg.query(sql,p); await sleep(jit()/2);
     r.rows.forEach(x=>x.updated_at=new Date(x.updated_at).toISOString()); return {data:this.one?(r.rows[0]||null):r.rows,error:null}; }
  if(this.op==='select'){ await sleep(jit()/2); let cols=this.cols==='*'?['updated_at'].concat(J,['rr_phase']):this.cols.split(',').map(s=>s.trim()); cols=[...new Set(cols)];
     const sel=cols.map(c=>c==='updated_at'?'updated_at::text as updated_at':c).join(','); const r=await pg.query(`select ${sel} from sport_manager_state where id=1`); const row=r.rows[0];
     const sz=JSON.stringify(row).length; stats.reads++; stats.bytesDown+=sz; stats.maxRow=Math.max(stats.maxRow,sz); await sleep(jit()/2+sz/PROF.down*1000); return {data:row,error:null}; }
  const body=JSON.stringify(this.patch); stats.bytesUp+=body.length; await sleep(jit()/2+body.length/PROF.up*1000);
  const sets=[],p=[]; for(const [k,v] of Object.entries(this.patch)){ if(k==='updated_at') sets.push(`updated_at=$${p.push(v)}::timestamptz`); else if(k==='rr_phase') sets.push(`rr_phase=$${p.push(v)}`); else sets.push(`${k}=$${p.push(JSON.stringify(v))}::jsonb`); }
  let where='id=1'; for(const [k,c,v] of this.f){ if(c==='id') continue; if(k==='eq') where+=` and ${c}=$${p.push(v)}::timestamptz`; else where+=` and ${c} is null`; }
  const before=(await pg.query('select updated_at::text u from sport_manager_state where id=1')).rows[0].u;
  const r=await pg.query(`update sport_manager_state set ${sets.join(',')} where ${where} returning id, updated_at::text as updated_at`,p); await sleep(jit()/2);
  if(r.rowCount===1){ stats.writes++; if(r.rows[0].updated_at===before) stats.sameTs++; const up=r.rows[0].updated_at;
     for(const d of devs.concat(extraDevs)) if(d!==this.dev) setTimeout(()=>{ try{ d.run(`(function(){ if(lastSyncedRow&&lastSyncedRow.updated_at===${JSON.stringify(up)}) return; requestRefresh(); })()`); stats.notif++; }catch(e){} }, jit()/2);
     return {data:r.rows,error:null}; }
  stats.casFail++; return {data:[],error:null}; } }
// ---- device ----
async function mkDevice(idx){ const pg=new Client({host:'/tmp/pgtest',port:55432,user:'postgres',database:DB}); await pg.connect(); await pg.query("select set_config('request.jwt.claims',$1,false)",[CL]);
  const dev={idx,pg,errors:[],syncErr:0,log:{taps:[],finish:[]},finishMs:[],saveMs:[],pendingPicker:null};
  const client={ from:t=>new Q(dev,t), channel(){return {on(){return this;},subscribe(){return this;}};},
    async rpc(fn,args){ await sleep(jit()/2); stats.lockRpc+=/lock/.test(fn)?1:0; let sql,p;
      const M={sm_lock_acquire:['select sm_lock_acquire($1,$2) r',['p_holder','p_ttl_ms']],sm_lock_release:['select sm_lock_release($1) r',['p_holder']],
        sm_court_apply:null,sm_court_seed:['select * from sm_court_seed($1,$2,$3,$4::jsonb)',['p_match_id','p_a','p_b','p_players']],sm_court_serve_set:['select * from sm_court_serve_set($1,$2,$3)',['p_match_id','p_st','p_idx']],
        sm_court_set:null,sm_court_clear:['select sm_court_clear($1) r',['p_match_id']]};
      if(fn==='sm_court_apply'){ const ks=['p_match_id','p_team','p_idx','p_type','p_delta']; if('p_op_id' in args) ks.push('p_op_id'); sql=`select * from sm_court_apply(${ks.map((_,i)=>'$'+(i+1)).join(',')})`; p=ks.map(k=>args[k]); }
      else if(fn==='sm_court_set'){ sql='select * from sm_court_set($1,$2,$3)'; p=[args.p_match_id,args.p_a,args.p_b]; }
      else { const m=M[fn]; sql=m[0]; p=m[1].map(k=>k==='p_players'?JSON.stringify(args[k]):args[k]); }
      try{ const r=await pg.query(sql,p); const row=r.rows[0];
        if(fn==='sm_lock_acquire'){ LK.acq++; const ok=row&&row.r===true; if(!ok) LK.acqFalse++; else { if(LK.cur&&LK.cur!==args.p_holder) LK.steals++; LK.cur=args.p_holder; } }
        if(fn==='sm_lock_release'){ if(LK.cur===args.p_holder) LK.cur=null; else LK.lostRelease++; }
        await sleep(jit()/2); const data=row&&('r' in row)?row.r:row; if(row&&row.updated_at instanceof Date) row.updated_at=row.updated_at.toISOString(); return {data:data===undefined?null:data,error:null}; }
      catch(e){ await sleep(jit()/2); return {data:null,error:{message:e.message,code:e.code==='42883'?'PGRST202':e.code}}; } } };
  const sb={ console:{log(){},info(){},warn(){},error:(...a)=>dev.errors.push(a.map(x=>String(x&&x.message||x)).join(' ').slice(0,160))},
    setTimeout,clearTimeout,setInterval,clearInterval,Date,Math,JSON,Promise,Object,Array,Map,Set,Number,String,Error,parseInt,parseFloat,isFinite,Boolean,Symbol,RegExp,
    supabaseClient:client,STATE_ROW_ID:1,window:{scoreDashboardOpen:false,scoreDashboardMatchId:null},localStorage:{getItem(){return null;},setItem(){}},navigator:{},
    document:{getElementById:id=>({value:id==='totalCourts'?String(N):'2',files:[]}),querySelector(){return null;}},
    timers:{},roundMixTimerRuntime:{},syncRoundMixTimerRuntime(){},roundMixElapsed:(id,t)=>t,syncTimers(){},init(){},
    alert(){},confirm(){return true;},pickRoundMixReferee:()=>null,
    openPlayerPicker:(cands,cur,cb)=>{ dev.pendingPicker=cb; }, openMultiPlayerPicker:(c,t,cb)=>{ dev.pendingMulti=cb; } };
  for(const n of Object.keys(defs)) if(STUB.test(n)&&!(n in sb)) sb[n]=(()=>{});
  const KW=new Set(['if','for','while','switch','catch','function','return','typeof','await','async','new','of','in','else','do','try','delete','void','throw','case']);
  for(const m of fcode.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)){ const n=m[1]; if(KW.has(n)||(n in sb)||(n in globalThis)||defs[n]&&!STUB.test(n)) continue; if(!(n in sb)) sb[n]=(()=>{}); }
  sb.markSyncError=()=>{dev.syncErr++;}; sb.markSyncSaving=()=>{}; sb.markSyncSuccess=()=>{}; sb.markSyncProgress=()=>{}; sb.showSyncStatus=()=>{};
  sb.__lockRec=(ms,got)=>{ LK.waits.push(ms); if(!got) LK.timeouts++; }; sb.__lockHold=(ms)=>{ LK.holds.push(ms); };
  vm.createContext(sb);
  vm.runInContext(`
    const STATE_COLUMNS=['players','matches_history','active_matches','finance_transactions','finance_settings','rr_teams','rr_matches','rr_settings','rr_phase','rr_bracket'];
    const _M3_COUNTERS=new Set(['a','b','scoreA','scoreB','matchPoints','matchOuts','matchFaults']);
    const ARCHIVE_ENABLED=${ARCH}; const ARCHIVE_KEEP_RECENT=${ARCH?0:1}; const USE_WRITE_LOCK=${LOCK}; const COURT_ROWS=true; const _LOCK_HOLDER='dev${idx}-'+Math.random().toString(36).slice(2); let _lockDepth=0;
    let _courtOpSeq=0,_courtOpIdSupported=true,courtRenderTimer=null; const courtPending={},courtChain={},courtScores={},courtServeLocal={},courtUndoStack={};
    var lastError=null,syncProgress=0;
    var players=[],matchesHistory=[],activeMatches=[],roundMixPreview=[],financeTransactions=[],financeSettings={payPerPlay:0},
        rrTeams=[],rrMatches=[],rrSettings={},rrPhase='setup',rrBracket=[],eventRegistry={activeEventId:null,events:[]},attendance={},
        stateLoaded=true,pendingScoreOps=0,saveInFlight=false,savePending=false,refreshRunning=false,refreshTimer=null,
        lastSyncedRow=null,scoreFlushDelay=250,lastApplyAttempts=1,applyCycleEma=500,lastRoundMixFailReason='',scoreOpQueue=Promise.resolve(),scoreBatch=[],scoreBatchTimer=null,
        roundMixMutationQueue=Promise.resolve(),currentEventMode='match';
    let _archiveRun=null; const _archivedHash={}; let _writeQueue=Promise.resolve(),_writeQueued=0,_saveQueuedPromise=null;   // antrean tulis tunggal (Tahap 2A fix)
    ${fcode}
  `,sb);
  dev._mut=[]; sb.__rec=r=>{ dev._mut.push(r); return r; };
  vm.runInContext(`{ const __o=safeRoundMixMutation; safeRoundMixMutation=function(...a){ return __o(...a).then(r=>__rec(r),e=>{ __rec(false); throw e; }); }; }`,sb);
  if(TRACE) vm.runInContext(`(function(){ const T=__tl, I=${idx};
      const w=(n,f)=>{ const o=eval(n); eval(n+'=f(o)'); };
      const _pn=()=>{ const p=players.find(x=>x.id==='p'+(I*2+1)); return p?p.name+'/L'+p.level:'-'; }; const _sn=()=>{ const p=((lastSyncedRow&&lastSyncedRow.players)||[]).find(x=>x.id==='p'+(I*2+1)); return p?p.name+'/L'+p.level:'-'; }; const ps=()=>'players='+players.length+' lastSynced.players='+(lastSyncedRow&&lastSyncedRow.players?lastSyncedRow.players.length:'-')+' edit[lokal='+_pn()+' | baseline='+_sn()+']';
      w('saveData',o=>async function(){ T(I,'saveData MULAI '+ps()); const r=await o.apply(this,arguments); T(I,'saveData SELESAI hasil='+r+' '+ps()); return r; });
      const ev=rs=>{ try{ const g=rs.__eventRegistry; const e=g.events.find(x=>x.id===g.activeEventId); const sn=e.snapshot; return 'event[aktif='+(sn.activeMatches||[]).map(m=>m.id.slice(-4)).join(',')+' riwayat='+(sn.matchesHistory||[]).length+']'; }catch(x){ return 'event[?]'; } };
      w('currentColumnsSnapshot',o=>function(){ const r=o.apply(this,arguments); T(I,'  simpan: ambil snapshot lokal players='+(r.players?r.players.length:'-')+' (baseline='+(lastSyncedRow&&lastSyncedRow.players?lastSyncedRow.players.length:'-')+') | snapshot-event-lokal '+ev(r.rr_settings||{})+' | baseline-event '+(lastSyncedRow&&lastSyncedRow.rr_settings?ev(lastSyncedRow.rr_settings):'-')); return r; });
      w('safeRoundMixMutationCore',o=>async function(){ T(I,'mutasi MULAI '+ps()); const r=await o.apply(this,arguments); T(I,'mutasi SELESAI hasil='+r+' '+ps()+' <- layar diganti dengan salinan server'); return r; });
      const pn=()=>{ const p=players.find(x=>x.id==='p'+(I*2+1)); return p?p.name+'/L'+p.level:'-'; };
      w('applyMergedColumnsToState',o=>function(){ const b=pn(); const r=o.apply(this,arguments); T(I,'  applyMergedColumnsToState: '+b+' -> '+pn()); return r; });
      w('applyServerRow',o=>function(){ const b=pn(); const r=o.apply(this,arguments); T(I,'  applyServerRow: '+b+' -> '+pn()); return r; });
      w('finishMatch',o=>async function(){ T(I,'finishMatch MULAI'); const r=await o.apply(this,arguments); T(I,'finishMatch SELESAI hasil='+r); return r; });
    })()`,Object.assign(sb,{__tl:(i,m)=>TL.push([Date.now(),i,m])}));
  dev.ctx=sb; dev.run=c=>vm.runInContext(c,sb); return dev; }
const waitMut=async(d,n0)=>{ for(let i=0;i<600&&d._mut.length<=n0;i++) await sleep(100); return d._mut.length>n0?d._mut[n0]:false; };
module.exports={};
async function main(){
  const admin=new Client({host:'/tmp/pgtest',port:55432,user:'postgres',database:DB}); await admin.connect();
  // ---- data awal (DB uji, bukan Production) ----
  const players=Array.from({length:NPLAY},(_,i)=>({id:'p'+(i+1),name:'Pemain '+(i+1),gender:i%2?'F':'M',level:[1,2,3,4][i%4],status:'active',deposit:0,birthDate:'1995-01-01',
    stats:{played:0,wins:0,points:0,out:0,fault:0,errors:0},careerStats:{played:20,wins:9,points:300,out:12,fault:8,errors:20},lastPartners:[],lastOpponents:[]}));
  const inEvent=players.slice(0,NPLAY-N); const att={}; inEvent.forEach(p=>att[p.id]=true);   // N pemain terakhir = member yang BELUM masuk event
  const mkEv=(id,hist)=>({id,name:id,mode:'match',status:'finished',attendance:att,snapshot:{playerStats:{},rotation:{},attendance:att,roundMixPreview:[],activeMatches:[],rrTeams:[],rrMatches:[],rrSettings:{totalCourts:N,teamSize:2},rrPhase:'setup',rrBracket:[],
     matchesHistory:Array.from({length:hist},(_,k)=>({id:'h'+id+k,round:1,courtName:'Lapangan 1',scoreA:21,scoreB:15,time:800,teamA:[0,1].map(j=>({...players[(k+j)%NPLAY],matchPoints:10})),teamB:[2,3].map(j=>({...players[(k+j+2)%NPLAY],matchPoints:7}))}))}});
  const cur=mkEv('ev1',0); cur.status='draft'; cur.snapshot.playerStats=Object.fromEntries(players.map(p=>[p.id,{played:0,wins:0,points:0,out:0,fault:0,errors:0}])); cur.snapshot.rotation=Object.fromEntries(players.map(p=>[p.id,{lastPartners:[],lastOpponents:[]}]));
  const events=[mkEv('old0',150),mkEv('old1',150),cur];
  await admin.query('delete from sm_court_score; delete from sm_court_op; delete from sport_manager_state_history; update sm_write_lock set holder=null,expires_at=\'epoch\'');
  await admin.query(`update sport_manager_state set players=$1::jsonb,matches_history='[]',active_matches='[]',finance_transactions='[]',finance_settings='{"payPerPlay":0}',rr_teams='[]',rr_matches='[]',rr_bracket='[]',rr_phase='setup',
     rr_settings=$2::jsonb, updated_at=now() where id=1`,[JSON.stringify(players),JSON.stringify({totalCourts:N,teamSize:2,__eventRegistry:{activeEventId:'ev1',events,picAssignments:{hostwasitIds:[]}}})]);
  const initRow=(await admin.query('select * from sport_manager_state where id=1')).rows[0]; initRow.updated_at=(await admin.query('select updated_at::text u from sport_manager_state')).rows[0].u;
  devs=[]; for(let i=0;i<N;i++) devs.push(await mkDevice(i));
  for(const d of devs) d.run(`(function(){ const data=${JSON.stringify(initRow)}; applyServerRow(data); eventRegistry.activeEventId='ev1'; ensurePicRegistry(); restoreEvent(eventRegistry.events.find(e=>e.id==='ev1'),false); })()`);
  const dbg=(...a)=>{ if(process.env.DEBUG) console.error('[dbg]',...a); };
  dbg('generate'); const gen=await devs[0].run('generateMatches()'); dbg('generate selesai ok=',gen,'aktif=',devs[0].run('activeMatches').length,'next=',devs[0].run('roundMixPreview').length,'err=',JSON.stringify(devs[0].errors.slice(0,3))); for(const d of devs) await d.run('runRefresh()').catch(()=>{});
  let archRuns=[], viewerLog={hydrated:0,stubWhileOpen:0,checks:0,err:[]}, archTimer=null, viewTimer=null, viewer=null;
  if(ARCH){ viewer=await mkDevice(N); extraDevs.push(viewer); viewer.run(`(function(){ const data=${JSON.stringify(initRow)}; applyServerRow(data); eventRegistry.activeEventId=null; })()`);
    const archTick=async(d)=>{ try{ const n=await d.run('archiveFinishedEvents()'); archRuns.push([d.idx,n]); }catch(e){ viewerLog.err.push('arsip: '+e.message); } };
    archTimer=setInterval(()=>{ archTick(devs[0]); if(devs[1]) archTick(devs[1]); },7000);   // dua device mengarsipkan bersamaan (idempotensi)
    let busy=false; viewTimer=setInterval(async()=>{ if(busy) return; busy=true; try{
        // viewer: buka event lama (hydrate) bila sudah berupa stub, lalu pastikan TETAP penuh walau ada save/refresh dari device lain
        const st=viewer.run(`(function(){ const e=eventRegistry.events.find(x=>x.id==='old0'); return e?{arch:!!e.archived,hyd:!!e._hydrated,n:((e.snapshot||{}).matchesHistory||[]).length,hasAtt:!!e.attendance}:null; })()`);
        if(st&&st.arch&&!st.hyd){ if(viewer.opened) viewerLog.stubWhileOpen++; else { const ok=await viewer.run(`hydrateEvent(eventRegistry.events.find(x=>x.id==='old0'))`); if(ok){ viewer.opened=true; viewerLog.hydrated++; } } }
        else if(st&&st.hyd){ viewerLog.checks++; if(!st.hasAtt||st.n!==150) viewerLog.stubWhileOpen++; }
        await viewer.run('runRefresh()').catch(()=>{});
      }catch(e){ viewerLog.err.push('viewer: '+e.message); } busy=false; },1500); }
  const T0=Date.now(); const sync=()=>Promise.all(devs.map(d=>d.run('scoreOpQueue').catch(()=>{})));
  const added={},toggled={},swapped={},finishedIds=[],clicks={}; const addedEvent={}; const addedEvent0={}; const fails={swap:0,add_member:0,add_event:0,toggle:0,finish:0,edit:0}; const edited={}; const attempts={}; const hangs=[];
  // ---- skenario: tiap device di lapanganya sendiri; ronde: ketuk skor -> BARRIER -> semua aksi state BERSAMAAN ----
  const waitMatch=async(d,seen)=>{ const court='Lapangan '+(d.idx+1); for(let w=0;w<400;w++){ const m=d.run('activeMatches').find(x=>x.courtName===court&&!seen.has(x.id)); if(m) return m; await sleep(300); } return null; };
  const seen=devs.map(()=>new Set()); let barrierPromise;
  for(let r=1;r<=ROUNDS;r++){
    dbg('ronde',r,'menunggu match');
    const ms=await Promise.all(devs.map(async d=>{ const m=await waitMatch(d,seen[d.idx]); if(m) seen[d.idx].add(m.id); return m; }));
    if(ms.some(m=>!m)) { violations.push(`ronde ${r}: ada lapangan tanpa match baru (NEXT/ronde hilang?)`); break; }
    // (a) ganti pemain lewat kode asli editMatchPlayerName di ronde 1 untuk device genap
    if(r===1) await Promise.all(devs.filter(d=>d.idx%2===0).map(async d=>{ const m=ms[d.idx];
       const cand=d.run(`(function(){ const inUse=new Set([...activeMatches].flatMap(x=>[...x.teamA,...x.teamB].map(p=>p.id))); return players.filter(p=>p.status==='active'&&activeEvent().attendance[p.id]&&!inUse.has(p.id)).map(p=>p.id); })()`);
       dbg('swap cand',d.idx,cand.length);
       const pick=cand[Math.floor(cand.length/ (N||1))*0 + (d.idx/2)%cand.length]; if(!pick) return;
       const n0=d._mut.length; d.run(`editMatchPlayerName(${JSON.stringify(m.id)},'teamA',0)`); const cb=d.pendingPicker; dbg('picker',!!cb,JSON.stringify(d.errors.slice(-2))); if(cb){ cb(pick); const okm=await waitMut(d,n0); if(okm) swapped[m.id]=pick; else fails.swap++; } }));
    await sleep(1500*PROF.rtt/40);
    // (b) ketukan skor lewat kode asli updateScore (jalur COURT_ROWS: sm_court_apply)
    const tapLoop=async(d,m,exp)=>{ for(let k=0;k<TARGET*2;k++){ const team=k%2?'teamB':'teamA', type=k%5===4?'fault':'point'; 
         if(type==='point'){ team==='teamA'?exp.a++:exp.b++; } else { team==='teamA'?exp.b++:exp.a++; }
         d.run(`updateScore(${JSON.stringify(m.id)},${JSON.stringify(team)},${k%2},${JSON.stringify(type)},false)`); await sleep(60); } };
    await Promise.all(devs.map(async d=>{ const m=ms[d.idx]; const exp=clicks[m.id]={a:0,b:0}; if(!(PAR&&SCORE)) await tapLoop(d,m,exp); }));
    if(!(PAR&&SCORE)){ await Promise.all(devs.map(d=>d.run('courtDrain('+JSON.stringify(ms[d.idx].id)+')').catch(()=>{}))); await sync(); }
    // (c) BARRIER: semua device melakukan beberapa aksi state SEKALIGUS (selesai match, tambah member+masuk event, ubah hadir/waiting list)
    let go; barrierPromise=new Promise(res=>go=res);
    const tasksPar=()=>devs.map(async d=>{ await barrierPromise; const m=ms[d.idx], t0=Date.now(); const newId='n'+r+'_'+d.idx; const jt=()=>Math.random()*STAG;
      const wid=d.run(`(function(){ const inUse=new Set([...activeMatches,...roundMixPreview].flatMap(x=>[...x.teamA,...x.teamB].map(p=>p.id))); const att=activeEvent().attendance; const c=players.filter(p=>p.id.startsWith('p')&&att[p.id]===true&&!inUse.has(p.id)).map(p=>p.id); return c[${d.idx}%Math.max(1,c.length)]; })()`);
      const ops=[
        (async()=>{ await sleep(jt()); if(SCORE){ await tapLoop(d,m,clicks[m.id]); await d.run('courtDrain('+JSON.stringify(m.id)+')').catch(()=>{}); } const ok=await d.run(`finishMatch(${JSON.stringify(m.id)},false)`); if(ok===false){ stats.finishFail++; fails.finish++; } else finishedIds.push(m.id); })(),
        (async()=>{ await sleep(jt()); d.run(`players.push({id:${JSON.stringify(newId)},name:'Baru ${r}-${d.idx}',gender:'M',level:2,status:'active',deposit:0,stats:{played:0,wins:0,points:0,out:0,fault:0},careerStats:{played:0,wins:0,points:0,out:0,fault:0,errors:0},ready:false})`);
           const p1=d.run('saveData()'); let p2=null; const newId2=newId+'b';
           if(RAPID){ await sleep(RAPID_GAP); d.run(`players.push({id:${JSON.stringify(newId2)},name:'Baru ${r}-${d.idx}b',gender:'F',level:2,status:'active',deposit:0,stats:{played:0,wins:0,points:0,out:0,fault:0},careerStats:{played:0,wins:0,points:0,out:0,fault:0,errors:0},ready:false})`); p2=d.run('saveData()'); }
           const sv=await p1; if(sv!==false) added[newId]=true; else fails.add_member++; d.saveRes=(d.saveRes||[]).concat([[newId,sv]]);
           if(p2){ const sv2=await p2; if(sv2!==false) added[newId2]=true; else fails.add_member++; }
           await sleep(jt()); d.run('addEventParticipant()'); const cb=d.pendingMulti; if(cb){ await cb([newId]); addedEvent[newId]=true; } })(),
        (async()=>{ await sleep(jt()); if(wid){ await d.run(`toggleEventAttendance(${JSON.stringify(wid)})`); toggled[wid]=false; } })() ].concat(RAPID?[(async()=>{ await sleep(jt()); await d.run('persistStateOnly()'); })()]:[]).concat(EDIT?[(async()=>{
          // EDIT member yang SUDAH ADA (nama + level) selagi mutasi lain berjalan; dua kali berurutan cepat
          const tid='p'+(d.idx*2+1);
          for(let e=0;e<2;e++){ await sleep(jt()); const nm='Edit r'+r+'.'+e+' d'+d.idx, lv=1+((r+e+d.idx)%4);
            const okL=d.run(`(function(){ const p=players.find(x=>x.id===${JSON.stringify(tid)}); if(!p) return false; p.name=${JSON.stringify(nm)}; p.level=${lv}; return true; })()`);
            if(!okL) continue; const sv=await d.run('saveData()'); (attempts[tid]=attempts[tid]||[]).push({name:nm,level:lv,ok:sv!==false}); if(sv!==false) edited[tid]={name:nm,level:lv}; else fails.edit++; }
        })()]:[]);
      await Promise.all(ops); d.finishMs.push(Date.now()-t0); });
    const tasks=PAR?tasksPar():devs.map(async d=>{ await barrierPromise; const m=ms[d.idx], t0=Date.now();
      // Urutan per device (seperti operator sungguhan: satu aksi selesai dulu), tetapi SEMUA device mulai bersamaan.
      let ok=await d.run(`finishMatch(${JSON.stringify(m.id)},false)`); let tr=0; while(ok===false&&tr<6){ tr++; stats.finishRetry++; await sleep(1500); await d.run('runRefresh()').catch(()=>{}); ok=await d.run(`finishMatch(${JSON.stringify(m.id)},false)`); }
      if(ok===false){ stats.finishFail++; fails.finish++; } if(ok!==false) finishedIds.push(m.id); d.finishMs.push(Date.now()-t0);
      if(MIX){
        const newId='n'+r+'_'+d.idx;
        d.run(`players.push({id:${JSON.stringify(newId)},name:'Baru ${r}-${d.idx}',gender:'M',level:2,status:'active',deposit:0,stats:{played:0,wins:0,points:0,out:0,fault:0},careerStats:{played:0,wins:0,points:0,out:0,fault:0,errors:0},ready:false})`);
        const sv=await d.run('saveData()'); if(sv!==false) added[newId]=true; else fails.add_member++; const nA=d._mut.length; d.run('addEventParticipant()'); const cb=d.pendingMulti; if(cb){ await cb([newId]); const okA=d._mut.length>nA?d._mut[nA]:false; if(okA) addedEvent[newId]=true; else fails.add_event++; }
        const wid=d.run(`(function(){ const inUse=new Set([...activeMatches,...roundMixPreview].flatMap(x=>[...x.teamA,...x.teamB].map(p=>p.id))); const att=activeEvent().attendance; const c=players.filter(p=>p.id.startsWith('p')&&att[p.id]===true&&!inUse.has(p.id)).map(p=>p.id); return c[${d.idx}%Math.max(1,c.length)]; })()`);
        if(wid){ const nT=d._mut.length; await d.run(`toggleEventAttendance(${JSON.stringify(wid)})`); const okT=await waitMut(d,nT); if(okT) toggled[wid]=false; else fails.toggle++; }
      } });
    await sleep(200); go(); const _hang=await Promise.race([Promise.all(tasks).then(()=>'ok'),sleep(HANG_MS).then(()=>'HANG')]); if(_hang==='HANG'){ hangs.push('ronde '+r+': aksi tidak selesai dalam '+(HANG_MS/1000)+' s'); break; }
    for(const d of devs) await d.run('runRefresh()').catch(()=>{}); await sleep(1200); for(const d of devs) await d.run('flushScoreBatch(); scoreOpQueue').catch(()=>{});
  }
  if(ARCH){ clearInterval(archTimer); await sleep(1500); for(let w=0;w<40&&viewer.run('0')===0;w++) await sleep(100); await devs[0].run('archiveFinishedEvents()').catch(()=>{}); await sleep(500); await viewer.run('runRefresh()').catch(()=>{}); clearInterval(viewTimer); await sleep(2500); }
  const wall=(Date.now()-T0)/1000;
  if(PAR){ const anyMutFail=devs.some(d=>d._mut.some(x=>x===false)); if(anyMutFail){ for(const k of Object.keys(addedEvent)) delete addedEvent[k]; for(const k of Object.keys(toggled)) delete toggled[k]; } }
  if(TRACE){ const t0=TL.length?TL[0][0]:0; fs.writeFileSync(process.env.TRACE_OUT||'/tmp/trace.txt',TL.map(([t,i,m])=>`+${String(t-t0).padStart(6)}ms dev${i} ${m}`).join('\n')); }
  // antrean tulis per device harus kosong (tidak ada deadlock / tugas yang tidak pernah selesai)
  let qLeft=[]; for(let w=0;w<60;w++){ qLeft=devs.map(d=>{ try{ return d.run('typeof _writeQueued==="number"?_writeQueued:0'); }catch(e){ return -1; } }); if(qLeft.every(x=>x===0)) break; await sleep(500); }
  // ---- verifikasi dari database (sumber kebenaran) ----
  const row=(await admin.query('select * from sport_manager_state where id=1')).rows[0];
  const reg=row.rr_settings.__eventRegistry, ev=reg.events.find(e=>e.id==='ev1'), snap=ev.snapshot, hist=snap.matchesHistory||[], act=snap.activeMatches||[], pv=snap.roundMixPreview||[];
  const res=[]; const chk=(name,ok,detail)=>res.push({name,ok,detail});
  hangs.forEach(h=>violations.push(h));
  chk('antrean tulis: semua device kosong di akhir (tanpa deadlock/tugas menggantung)', qLeft.every(x=>x===0), 'sisa antrean per device='+JSON.stringify(qLeft));
  { const ids=Object.keys(edited); const okE=ids.filter(id=>{ const p=row.players.find(x=>x.id===id); if(!p) return false; const at=attempts[id]||[]; let lastOk=-1; at.forEach((x,k)=>{ if(x.ok) lastOk=k; });
      // lulus bila server = edit sukses terakhir ATAU edit yang lebih baru yang dilaporkan GAGAL ke user (boleh tetap masuk lewat retry), tidak boleh nilai yang lebih lama
      return at.slice(Math.max(0,lastOk)).some(x=>x.name===p.name&&x.level===p.level); });
    if(EDIT) chk('EDIT member yang sudah ada: perubahan terakhir tiap device tersimpan (tidak tertimpa mutasi)', okE.length===ids.length&&ids.length>0, okE.length+'/'+ids.length+(okE.length<ids.length?' hilang: '+ids.filter(i=>!okE.includes(i)).join(','):'')+'; gagal terlihat='+fails.edit); }
  const pids=new Set(row.players.map(p=>p.id));
  chk('peserta: semua member yang dilaporkan sukses ada di Data Member (tidak hilang/ganda)', Object.keys(added).every(id=>row.players.filter(p=>p.id===id).length===1), `${Object.keys(added).filter(id=>row.players.some(p=>p.id===id)).length}/${Object.keys(added).length}; jumlah id ganda=${row.players.length-pids.size}`);
  chk('peserta: semua member yang dilaporkan sukses masuk daftar event (waiting list)', Object.keys(addedEvent).every(id=>ev.attendance&&ev.attendance[id]===true||(snap.attendance&&snap.attendance[id]===true)), `${Object.keys(addedEvent).filter(id=>(ev.attendance&&ev.attendance[id]===true)||(snap.attendance&&snap.attendance[id]===true)).length}/${Object.keys(addedEvent).length}`);
  const attNow={...(snap.attendance||{}),...(ev.attendance||{})};
  chk('waiting list: perubahan hadir->tidak hadir tiap device tersimpan', Object.keys(toggled).every(id=>attNow[id]===false), `${Object.keys(toggled).filter(id=>attNow[id]===false).length}/${Object.keys(toggled).length}`);
  const expFinish=finishedIds.length;
  chk('riwayat: semua match selesai tercatat tepat 1x', hist.length===expFinish&&new Set(hist.map(m=>m.id)).size===hist.length&&finishedIds.every(id=>hist.some(h=>h.id===id)), `riwayat=${hist.length}, selesai=${expFinish}, ganda=${hist.length-new Set(hist.map(m=>m.id)).size}`);
  chk('riwayat: kolom matches_history == snapshot event', row.matches_history.length===hist.length, `${row.matches_history.length} vs ${hist.length}`);
  let scoreBad=0; for(const h of hist){ const e=clicks[h.id]; if(e&&(h.scoreA!==e.a||h.scoreB!==e.b)) scoreBad++; }
  chk('skor: skor akhir di riwayat = jumlah klik', scoreBad===0, `tidak cocok=${scoreBad}/${hist.length}`);
  const sw=Object.entries(swapped).filter(([mid])=>finishedIds.includes(mid)); /* hanya match yang selesainya dilaporkan SUKSES; match yang gagal-selesai sudah terlihat user */ const swOk=sw.filter(([mid,pid])=>{ const h=hist.find(x=>x.id===mid); return h&&[...h.teamA,...h.teamB].some(p=>p.id===pid); }).length;
  chk('ganti pemain (✏️): pemain pengganti benar-benar tercatat bermain', swOk===sw.length, `${swOk}/${sw.length}`);
  const rec={}; hist.forEach(m=>{ const w=m.scoreA>m.scoreB?'A':m.scoreB>m.scoreA?'B':null; [['A',m.teamA],['B',m.teamB]].forEach(([t,l])=>l.forEach(p=>{ const s=rec[p.id]=rec[p.id]||{played:0,wins:0,points:0}; s.played++; if(w===t)s.wins++; s.points+=p.matchPoints||0; })); });
  const bad=row.players.filter(p=>{ const r=rec[p.id]||{played:0,wins:0,points:0}; return p.stats.played!==r.played||p.stats.wins!==r.wins||p.stats.points!==r.points; }).length;
  chk('statistik pemain (main/menang/poin) = hitungan dari riwayat', bad===0, `tidak cocok=${bad}/${row.players.length}`);
  const snapBad=Object.entries(snap.playerStats||{}).filter(([id,s])=>(rec[id]?.played||0)!==s.played).length;
  chk('statistik di snapshot event = riwayat', snapBad===0, `tidak cocok=${snapBad}`);
  let rotBad=0; for(const h of hist){ for(const [a,b] of [[0,1]]){ for(const t of [h.teamA,h.teamB]){ const rot=snap.rotation||{}; const x=rot[t[a].id]; if(!x||!(x.lastPartners||[]).includes(t[b].id)) rotBad++; } } }
  chk('rotasi: partner dari tiap match tercatat di rotasi', rotBad===0, `hilang=${rotBad}`);
  if(ARCH){
    const cj=v=>JSON.stringify(v,(k,x)=>(x&&typeof x==='object'&&!Array.isArray(x))?Object.keys(x).sort().reduce((o,kk)=>(o[kk]=x[kk],o),{}):x);
    const archRows=Object.fromEntries((await admin.query('select event_id,data from sm_event_archive')).rows.map(r=>[r.event_id,r.data]));
    const old=events.filter(e=>e.id!=='ev1'); const regEv=Object.fromEntries(reg.events.map(e=>[e.id,e]));
    const nStub=old.filter(o=>regEv[o.id]&&regEv[o.id].archived).length;
    chk('ARSIP: tiap event lama utuh (di baris utama) ATAU stub dengan arsip IDENTIK dengan aslinya', old.every(o=>{ const e=regEv[o.id]; if(!e) return false; if(!e.archived) return cj(e)===cj(o); return archRows[o.id]&&cj(archRows[o.id])===cj(o); }), 'stub='+nStub+'/'+old.length+' arsip='+Object.keys(archRows).length);
    chk('ARSIP: event ev1 (yang sedang dimainkan) TIDAK pernah menjadi stub', !regEv.ev1.archived, '');
    chk('ARSIP: stub di baris utama ramping (tanpa attendance, riwayat 150 match tetap ada)', nStub===0||old.filter(o=>regEv[o.id].archived).every(o=>!regEv[o.id].attendance&&(regEv[o.id].snapshot.matchesHistory||[]).length===150), 'stub='+nStub);
    { const cnt={}; hist.forEach(m=>[...m.teamA,...m.teamB].forEach(p=>cnt[p.id]=(cnt[p.id]||0)+1));
      chk('ARSIP: statistik karier pemain = awal + jumlah match event berjalan (event lama yang diarsipkan tidak mengubah/mengganda)', players.filter(p=>row.players.some(q=>q.id===p.id)).every(p=>{ const q=row.players.find(x=>x.id===p.id); return q.careerStats.played===p.careerStats.played+(cnt[p.id]||0); }), 'pemain dicek='+players.length); }
    chk('ARSIP: event yang sedang dibuka di device viewer TIDAK berubah menjadi stub di layar (selama & sesudah save/refresh device lain)', viewerLog.stubWhileOpen===0&&(viewerLog.hydrated>0||nStub===0), 'hydrate='+viewerLog.hydrated+' cek_penuh='+viewerLog.checks+' stub_saat_dibuka='+viewerLog.stubWhileOpen);
    const vs=viewer.run(`(function(){ const e=eventRegistry.events.find(x=>x.id==='old0'); return e?{arch:!!e.archived,hyd:!!e._hydrated,n:((e.snapshot||{}).matchesHistory||[]).length,att:!!e.attendance}:null; })()`);
    chk('ARSIP: viewer akhir: event terbuka lengkap (150 match + kehadiran)', !vs||!vs.arch||(vs.hyd&&vs.n===150&&vs.att), JSON.stringify(vs));
    const fresh=await mkDevice(N+1); extraDevs.push(fresh); fresh.run(`(function(){ const data=${JSON.stringify(row)}; applyServerRow(data); })()`);
    let reopenOk=true; for(const o of old){ const ok=await fresh.run(`(async()=>{ const e=eventRegistry.events.find(x=>x.id===${JSON.stringify(o.id)}); const r=await hydrateEvent(e); return r?JSON.stringify(r,(k,x)=>k==='_hydrated'||k==='archived'?undefined:x):null; })()`); const got=ok?JSON.parse(ok):null; if(!got||cj(got)!==cj({...o,archived:undefined})&&cj(got)!==cj(o)) reopenOk=false; }
    chk('ARSIP: device BARU membuka tiap event lama (hydrate) -> isi identik dengan aslinya', reopenOk, ''); await fresh.pg.end();
    chk('ARSIP: tidak ada error pengarsipan/viewer', viewerLog.err.length===0, JSON.stringify(viewerLog.err.slice(0,3)));
  }
  const ids=act.flatMap(m=>[...m.teamA,...m.teamB].map(p=>p.id)), pvids=pv.flatMap(m=>[...m.teamA,...m.teamB].map(p=>p.id));
  chk('ronde/match aktif: tiap lapangan tepat 1 match, tanpa pemain ganda', new Set(act.map(m=>m.courtName)).size===act.length&&new Set(ids).size===ids.length&&act.length===N, `match aktif=${act.length}/${N}`);
  chk('NEXT: tanpa pemain ganda, tidak bentrok dengan yang sedang main', new Set(pvids).size===pvids.length&&!pvids.some(i=>ids.includes(i)), `NEXT=${pv.length}`);
  chk('NEXT: tiap lapangan yang main punya NEXT (selama pemain menunggu cukup)', pv.length>=Math.min(act.length, Math.floor((row.players.filter(p=>p.status==='active'&&attNow[p.id]).length)/4)), `NEXT=${pv.length} untuk ${act.length} lapangan`);
  const rounds=hist.map(m=>m.round); chk('ronde: nomor ronde terisi', rounds.every(x=>Number.isFinite(x)), `ronde=${[...new Set(rounds)].sort().join(',')}`);
  const _cnt={}; pvids.forEach(i=>_cnt[i]=(_cnt[i]||0)+1); const diagNext={dupNEXT:Object.keys(_cnt).filter(i=>_cnt[i]>1),NEXTvsAktif:pvids.filter(i=>ids.includes(i)),NEXTmatch:pv.map(m=>m.id.slice(-4)+':'+[...m.teamA,...m.teamB].map(p=>p.id).join('/'))};
  const diag={diagNext,hilang_member:Object.keys(added).filter(id=>!row.players.some(p=>p.id===id)),hilang_dari_event:Object.keys(addedEvent).filter(id=>!((ev.attendance&&ev.attendance[id]===true)||(snap.attendance&&snap.attendance[id]===true))),finishedIds:finishedIds.map(x=>x.slice(-4)),aktif:act.map(m=>m.id.slice(-4)+'@'+m.courtName),riwayat:hist.map(m=>m.id.slice(-4)),aktifDuplikat:act.filter(m=>hist.some(h=>h.id===m.id)).map(m=>m.id.slice(-4))};
  const pct=(a,q)=>{ const s=[...a].sort((x,y)=>x-y); return s.length?s[Math.min(s.length-1,Math.floor(s.length*q))]:0; };
  const fm=devs.flatMap(d=>d.finishMs), hs=(await admin.query('select count(*)::int n from sport_manager_state_history')).rows[0].n;
  const errAgg={}; devs.forEach(d=>d.errors.forEach(e=>{ const k=e.slice(0,90); errAgg[k]=(errAgg[k]||0)+1; }));
  const out={config:{N,lock:LOCK,profile:PROFILE,rounds:ROUNDS,pemain:NPLAY,row_kb:Math.round(stats.maxRow/1024)},wall_s:+wall.toFixed(1),
    semua_lulus:res.every(r=>r.ok)&&violations.length===0, diag, pemeriksaan:res.map(r=>`${r.ok?'LULUS':'GAGAL'}  ${r.name}  [${r.detail}]`), pelanggaran:violations,
    performa:{tulis_sukses:stats.writes,cas_ditolak:stats.casFail,persen_cas_ditolak:+(stats.casFail/Math.max(1,stats.casFail+stats.writes)*100).toFixed(0),panggilan_lock:stats.lockRpc,baca:stats.reads,unduh_mb:+(stats.bytesDown/1e6).toFixed(1),
      aksi_total_ms:{median:pct(fm,.5),p90:pct(fm,.9),maks:fm.length?Math.max(...fm):0},tombol_selesai_diulang:stats.finishRetry,selesai_gagal_total:stats.finishFail,updated_at_sama_dua_kali:stats.sameTs,error_sinkron_ke_user:devs.reduce((s,d)=>s+d.syncErr,0),operasi_gagal_terlihat_user:fails,snapshot_backup:hs},
    lock:{ttl_file:(process.env.TTLTAG||'8000'),acquire_panggilan:LK.acq,acquire_ditolak:LK.acqFalse,tunggu_ms:{median:pct(LK.waits,.5),p90:pct(LK.waits,.9),maks:LK.waits.length?Math.max(...LK.waits):0},lock_tidak_didapat_failopen:LK.timeouts,tahan_ms:{median:pct(LK.holds,.5),p90:pct(LK.holds,.9),maks:LK.holds.length?Math.max(...LK.holds):0},lock_direbut_sebelum_selesai:LK.steals,release_lock_yang_sudah_hilang:LK.lostRelease},
    arsip:ARCH?{upsert:AST.upserts,upsert_mb:+(AST.upsertBytes/1e6).toFixed(2),hydrate:AST.hydrates,hydrate_mb:+(AST.hydrateBytes/1e6).toFixed(2),putaran_arsip:archRuns.length,viewer:viewerLog}:undefined,
    console_error:Object.entries(errAgg).slice(0,5).map(([k,v])=>v+'x '+k)};
  console.log(JSON.stringify(out,null,1));
  for(const d of devs) await d.pg.end(); await admin.end(); process.exit(0);
}
main().catch(e=>{ console.error('HARNESS ERROR',e); process.exit(2); });
