// Menjalankan KODE KLIEN ASLI (courtEnqueue, courtNewOpId, courtApplyRpc diekstrak dari index.html) dengan supabaseClient palsu
// yang berbicara ke Postgres uji. Respons dibuang secara acak SETELAH commit (kasus terburuk).
const fs=require('fs'), vm=require('vm'), {Client}=require('pg');
const DB=process.argv[2]||'st', LOSS=+(process.argv[3]||0.1), N=+(process.argv[4]||6), TAPS=+(process.argv[5]||25);
const src=fs.readFileSync('/home/claude/v2-remote/index.html','utf8');
const i0=src.indexOf('    function courtEnqueue('), i1=src.indexOf('    // TAMPILAN LAPANGAN (landscape)');
const code=src.slice(i0,i1);
const CL=JSON.stringify({email:'aurasportsclub@aura-manager.app'});
(async()=>{
  const admin=new Client({host:'/tmp/pgtest',port:55432,user:'postgres',database:DB}); await admin.connect();
  await admin.query('delete from sm_court_score'); try{await admin.query('delete from sm_court_op');}catch(e){}
  let sentRpc=0, lost=0, noOpId=0; const opIdsPerClick=new Map();
  const devices=[];
  for(let d=0; d<N; d++){
    const pg=new Client({host:'/tmp/pgtest',port:55432,user:'postgres',database:DB}); await pg.connect(); await pg.query("select set_config('request.jwt.claims',$1,false)",[CL]);
    const ctx={console:{warn(){},error(){},log(){}}, window:{}, crypto:require('crypto'), document:{hidden:false}, setTimeout, courtPending:{}, courtChain:{}, courtScores:{}, courtServeLocal:{}, _LOCK_HOLDER:'dev'+d,
      _sleep:ms=>new Promise(r=>setTimeout(r,ms/10)), courtRenderSoon(){}, markSyncError(){}, loadCourtScores:async()=>{},
      supabaseClient:{ async rpc(fn,args){ sentRpc++;
        if(fn!=='sm_court_apply') return {data:null,error:null};
        if(!('p_op_id' in args)) noOpId++;
        const params = ('p_op_id' in args) ? [args.p_match_id,args.p_team,args.p_idx,args.p_type,args.p_delta,args.p_op_id] : [args.p_match_id,args.p_team,args.p_idx,args.p_type,args.p_delta];
        const sql = params.length===6 ? 'select * from sm_court_apply($1,$2,$3,$4,$5,$6)' : 'select * from sm_court_apply($1,$2,$3,$4,$5)';
        try{ const r=await pg.query(sql,params);
          if(Math.random()<LOSS){ lost++; return {data:null,error:{message:'Failed to fetch',code:'FETCH'}}; }   // commit sudah terjadi, respons tak sampai
          return {data:r.rows[0],error:null};
        }catch(e){ return {data:null,error:{message:e.message, code: e.code==='42883'?'PGRST202':e.code}}; } } } };
    vm.createContext(ctx); vm.runInContext(code,ctx); devices.push({ctx,pg,d});
  }
  const exp={}; let clicks=0;
  await Promise.all(devices.map(async({ctx,d})=>{
    const m='M'+(d%6), team='teamA', idx=Math.floor(d/6)%2;
    const tap=async(type,delta)=>{ clicks++; const e=exp[m]=exp[m]||{a:0,b:0}; const toA=type==='point'; if(toA) e.a+=delta; else e.b+=delta;
      const opId=ctx.courtNewOpId();                                        // seperti di sender asli: dibuat sekali per klik
      await ctx.courtEnqueue(m, async()=>ctx.courtApplyRpc({p_match_id:m,p_team:team,p_idx:idx,p_type:type,p_delta:delta},opId)); };
    for(let r=0;r<TAPS;r++){ for(const t of ['point','point','fault']) await tap(t,1); await tap('point',-1); await tap('fault',-1); }
  }));
  const rows=(await admin.query('select match_id,score_a,score_b,players from sm_court_score order by 1')).rows; let ok=true, det=[];
  for(const r of rows){ const e=exp[r.match_id]; let sa=0,sb=0; for(const [k,v] of Object.entries(r.players)){ if(k.startsWith('teamA')){sa+=v.p;sb+=v.o+v.f;} else {sb+=v.p;sa+=v.o+v.f;} }
    const good=r.score_a===e.a&&r.score_b===e.b&&r.score_a===sa&&r.score_b===sb; if(!good){ok=false; det.push(`${r.match_id}: db=${r.score_a}-${r.score_b} harus=${e.a}-${e.b}`);} }
  console.log(JSON.stringify({db:DB,devices:N,loss:LOSS,clicks,rpc_dikirim:sentRpc,respons_hilang:lost,panggilan_tanpa_op_id:noOpId,hasil:ok?'LULUS skor=klik':'GAGAL '+det.join('; ')}));
  for(const x of devices) await x.pg.end(); await admin.end();
})();
