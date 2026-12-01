// Uji Tahap 1. Mode: loss (respons hilang setelah commit, klien mengulang dengan op_id SAMA), twins (request kembar bersamaan), diff (bandingkan lama vs baru)
const { Client } = require('pg');
const CL = JSON.stringify({email:'aurasportsclub@aura-manager.app'});
const mk = async db => { const c=new Client({host:'/tmp/pgtest',port:55432,user:'postgres',database:db}); await c.connect(); await c.query("select set_config('request.jwt.claims',$1,false)",[CL]); return c; };
const uuid = () => require('crypto').randomUUID();
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const results = [];
function rec(name, ok, detail){ results.push({name, ok, detail}); console.log((ok?'LULUS  ':'GAGAL  ')+name+(detail?'  -> '+detail:'')); }

async function lossTest(N, LOSS, MODE, ROUNDS){
  const admin = await mk('st'); await admin.query('delete from sm_court_score; delete from sm_court_op');
  const devs = await Promise.all(Array.from({length:N},()=>mk('st')));
  const exp = {}; let clicks=0, sends=0, lostResp=0, dupSuppressed=0;
  const matchOf = d => MODE==='same' ? 'M1' : 'M'+(d%6);
  await Promise.all(devs.map(async (c,d)=>{
    const m = matchOf(d), team='teamA', idx = MODE==='same' ? d%2 : Math.floor(d/6)%2;
    const click = async (type, delta) => {
      clicks++; const op = uuid();                       // satu id per klik, dipakai ulang di semua retry
      const e = exp[m] = exp[m] || {a:0,b:0}; const toA = type==='point' ? team==='teamA' : team==='teamB'; if(toA) e.a+=delta; else e.b+=delta;
      for(let i=0;i<8;i++){                              // lebih longgar dari klien (4x) agar tiap klik pasti sampai
        sends++;
        try { await c.query('select * from sm_court_apply($1,$2,$3,$4,$5,$6)',[m,team,idx,type,delta,op]);
              if(Math.random()<LOSS){ lostResp++; throw new Error('respons hilang'); } return; }
        catch(err){ await sleep(2); }
      }
      throw new Error('klik gagal total');
    };
    for(let r=0;r<ROUNDS;r++){
      for(const t of ['point','point','fault','out','error']) await click(t,1);
      for(const t of ['point','fault']) await click(t,-1);
    }
  }));
  const rows=(await admin.query('select match_id,score_a,score_b,players from sm_court_score order by 1')).rows;
  let ok=true, detail=[];
  for(const r of rows){ const e=exp[r.match_id]; let sa=0,sb=0; for(const [k,v] of Object.entries(r.players)){ if(k.startsWith('teamA')){sa+=v.p;sb+=v.o+v.f;} else {sb+=v.p;sa+=v.o+v.f;} }
    if(!(r.score_a===e.a&&r.score_b===e.b&&r.score_a===sa&&r.score_b===sb)){ ok=false; detail.push(`${r.match_id}:db=${r.score_a}-${r.score_b} exp=${e.a}-${e.b} stat=${sa}-${sb}`); } }
  const ops=(await admin.query('select count(*)::int n from sm_court_op')).rows[0].n;
  const extra = sends-clicks;
  rec(`respons hilang ${(LOSS*100)}% | ${N} device | ${MODE==='same'?'1 pertandingan':'6 lapangan'}`, ok && ops===clicks,
      `klik=${clicks} op tercatat=${ops} pengiriman=${sends} (retry=${extra}, respons hilang=${lostResp}) ${ok?'skor=klik, statistik pemain konsisten':detail.join(' ; ')}`);
  for(const c of devs) await c.end(); await admin.end();
}

async function twins(){
  const a=await mk('st'), b=await mk('st'), c=await mk('st'), admin=await mk('st'); await admin.query('delete from sm_court_score; delete from sm_court_op');
  // 1) id sama dikirim 3x BERSAMAAN dari 3 koneksi, 200 klik
  let bad=0; for(let i=0;i<200;i++){ const op=uuid(); await Promise.all([a,b,c].map(x=>x.query("select * from sm_court_apply('T1','teamA',0,'point',1,$1)",[op]))); }
  let r=(await admin.query("select score_a,players->'teamA.0'->>'p' p from sm_court_score where match_id='T1'")).rows[0];
  rec('request kembar bersamaan (3 koneksi, id sama, 200 klik)', r.score_a===200 && r.p==='200', `skor=${r.score_a} (harus 200)`);
  // 2) id sama dikirim ulang berurutan
  const op=uuid(); for(let i=0;i<5;i++) await a.query("select * from sm_court_apply('T2','teamA',0,'fault',1,$1)",[op]);
  r=(await admin.query("select score_b from sm_court_score where match_id='T2'")).rows[0]; rec('id sama dikirim 5x berurutan -> dihitung 1x', r.score_b===1, `skor_b=${r.score_b}`);
  // 3) klik berbeda tidak boleh ikut terbuang
  for(let i=0;i<10;i++) await a.query("select * from sm_court_apply('T3','teamA',0,'point',1,$1)",[uuid()]);
  r=(await admin.query("select score_a from sm_court_score where match_id='T3'")).rows[0]; rec('10 klik berbeda -> semua dihitung', r.score_a===10, `skor=${r.score_a}`);
  // 4) kompatibel mundur: tanpa op_id tetap jalan (apa adanya)
  await a.query("select * from sm_court_apply('T4','teamA',0,'point',1)"); await a.query("select * from sm_court_apply('T4','teamA',0,'point',1,null)");
  r=(await admin.query("select score_a from sm_court_score where match_id='T4'")).rows[0]; rec('tanpa op_id (klien lama) tetap bekerja', r.score_a===2, `skor=${r.score_a}`);
  // 5) klik -Point saat skor 0 (tidak berubah) lalu dikirim ulang setelah ada poin dari device lain: tidak boleh terlanjur dieksekusi
  const opm=uuid(); await a.query("select * from sm_court_apply('T5','teamA',0,'point',-1,$1)",[opm]);
  await b.query("select * from sm_court_apply('T5','teamA',0,'point',1,$1)",[uuid()]);
  await a.query("select * from sm_court_apply('T5','teamA',0,'point',-1,$1)",[opm]);
  r=(await admin.query("select score_a from sm_court_score where match_id='T5'")).rows[0]; rec('retry -Point yang dulu diabaikan (skor 0) tidak ikut mengurangi', r.score_a===1, `skor=${r.score_a} (harus 1)`);
  // 6) retry terlambat setelah pertandingan selesai (sm_court_clear) tidak membuat baris yatim
  const opl=uuid(); await a.query("select * from sm_court_apply('T6','teamA',0,'point',1,$1)",[opl]); await a.query("select sm_court_clear('T6')");
  await a.query("select * from sm_court_apply('T6','teamA',0,'point',1,$1)",[opl]);
  r=(await admin.query("select count(*)::int n from sm_court_score where match_id='T6'")).rows[0]; rec('retry terlambat setelah selesai tidak menghidupkan lagi baris lapangan', r.n===0, `baris=${r.n}`);
  // 7) error di tengah (rollback) tidak menghabiskan op_id: parameter salah -> op_id tidak tercatat, klik sah berikutnya tetap dihitung
  const ope=uuid(); try{ await a.query("select * from sm_court_apply('T7','teamX',0,'point',1,$1)",[ope]); }catch(e){}
  await a.query("select * from sm_court_apply('T7','teamA',0,'point',1,$1)",[ope]);
  r=(await admin.query("select score_a from sm_court_score where match_id='T7'")).rows[0]; rec('permintaan gagal tidak "menghabiskan" op_id', r.score_a===1, `skor=${r.score_a}`);
  for(const x of [a,b,c,admin]) await x.end();
}

// Perbandingan perilaku: urutan acak yang sama (seed tetap) lewat fungsi LAMA (st_old) dan BARU (st, op_id unik) harus menghasilkan baris identik, termasuk pelacak servis.
async function diff(){
  const o=await mk('st_old'), n=await mk('st'); await o.query('delete from sm_court_score'); await n.query('delete from sm_court_score; delete from sm_court_op');
  let s=12345; const rnd=()=> (s=(s*1103515245+12345)&0x7fffffff)/0x7fffffff;
  for(const c of [o,n]) await c.query("select * from sm_court_seed('D1',0,0,'{}'::jsonb)");
  for(const c of [o,n]) await c.query("select * from sm_court_serve_set('D1','A',0)");
  const types=['point','out','fault','error'], teams=['teamA','teamB']; let steps=0;
  for(let i=0;i<4000;i++){ const t=types[Math.floor(rnd()*4)], tm=teams[Math.floor(rnd()*2)], ix=Math.floor(rnd()*2), dl=rnd()<0.7?1:-1;
    await o.query("select * from sm_court_apply('D1',$1,$2,$3,$4)",[tm,ix,t,dl]);
    await n.query("select * from sm_court_apply('D1',$1,$2,$3,$4,$5)",[tm,ix,t,dl,uuid()]); steps++; }
  const q="select score_a,score_b,players,serve from sm_court_score where match_id='D1'";
  const ro=(await o.query(q)).rows[0], rn=(await n.query(q)).rows[0];
  rec(`rumus skor/fault/servis identik lama vs baru (${steps} operasi acak, termasuk -Point/-Fault di batas 0)`, JSON.stringify(ro)===JSON.stringify(rn), `lama=${ro.score_a}-${ro.score_b} baru=${rn.score_a}-${rn.score_b}`);
  await o.end(); await n.end();
}

(async()=>{
  const what=process.argv[2];
  if(what==='twins') await twins();
  else if(what==='diff') await diff();
  else if(what==='loss'){ for(const N of [3,6,10]) for(const L of [0.02,0.2]) for(const M of ['diff','same']) await lossTest(N,L,M,30); }
  const bad=results.filter(r=>!r.ok).length; console.log(`RINGKAS ${what}: ${results.length-bad}/${results.length} lulus`); process.exit(bad?1:0);
})();
