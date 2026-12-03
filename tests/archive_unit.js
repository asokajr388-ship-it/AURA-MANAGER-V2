// Uji unit 2C: (1) stub arsip tidak mengubah statistik karier/event; (2) hydrate round-trip; (3) keepHydrated.
const fs=require('fs'),vm=require('vm');
const src=fs.readFileSync(process.env.FILE||'../index.html','utf8');
const js=src.match(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g).map(x=>x.replace(/<\/?script[^>]*>/g,'')).sort((a,b)=>b.length-a.length)[0];
function grab(name){ const m=new RegExp('^ {4}(?:async\\s+)?function\\s+'+name+'\\s*\\(','m').exec(js); if(!m) throw new Error('fungsi tidak ada: '+name);
  let i=js.indexOf('{',m.index+m[0].length-1), d=0, j=i; for(;j<js.length;j++){ if(js[j]=='{')d++; else if(js[j]=='}'){d--; if(!d)break;} } return js.slice(m.index,j+1); }
const names=['cloneJSON','slimHistoryPlayer','slimHistoryEntry','archiveStubOf','compactRegistryForWrite','keepHydrated','activeEvent','ensureCareerStatsFromHistory','archiveCandidates'];
const ctx={console,JSON,Math,Number,String,Array,Set,Map,Object}; vm.createContext(ctx);
vm.runInContext("var players=[],eventRegistry={events:[],activeEventId:null},ARCHIVE_KEEP_RECENT=1;\n"+names.map(grab).join('\n')+"\nthis.api={cloneJSON,archiveStubOf,compactRegistryForWrite,keepHydrated,ensureCareerStatsFromHistory,archiveCandidates};",ctx);
const {api}=ctx; let fail=0; const ok=(c,m)=>{console.log((c?'LULUS  ':'GAGAL  ')+m); if(!c)fail++;};
// fixture: 8 pemain, 6 event selesai (match id sengaja BERIRISAN antar event), 1 event aktif
let seed=7; const rnd=()=>(seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;
const mkPlayers=()=>Array.from({length:8},(_,i)=>({id:'p'+i,name:'P'+i,level:2,stats:{},careerStats:{},lastPartners:['x'],lastOpponents:['y'],photo:'u'}));
const mkHist=(ev,n)=>Array.from({length:n},(_,k)=>{const ids=[...Array(8).keys()].sort(()=>rnd()-.5).slice(0,4).map(i=>'p'+i);
  const pl=(id)=>({id,name:id,level:2,stats:{played:3},careerStats:{played:9},lastPartners:['a','b'],lastOpponents:['c'],matchPoints:Math.floor(rnd()*21),matchOuts:Math.floor(rnd()*3),matchFaults:Math.floor(rnd()*3)});
  return {id:(k%5===0&&ev>0)?'shared'+k:'m'+ev+'_'+k,round:k+1,courtName:'C1',scoreA:Math.floor(rnd()*21),scoreB:Math.floor(rnd()*21),finishedAt:'2026-01-0'+(ev+1),teamA:ids.slice(0,2).map(pl),teamB:ids.slice(2).map(pl)};});
const mkEv=(i,st)=>({id:'e'+i,name:'Event '+i,mode:'match',status:st,date:'2026-01-0'+(i+1),updatedAt:'2026-01-0'+(i+1)+'T10:00:00Z',attendance:{p0:true,p1:true},snapshot:{playerStats:{p0:{}},rotation:{},attendance:{p0:true},activeMatches:[],rrSettings:{totalCourts:3,teamSize:2},matchesHistory:mkHist(i,15)}});
const events=[...[0,1,2,3,4,5].map(i=>mkEv(i,'finished')),mkEv(6,'ongoing')];
function stats(reg){ ctx.players=mkPlayers(); ctx.eventRegistry=reg; api.ensureCareerStatsFromHistory(); return JSON.stringify(ctx.players.map(p=>[p.careerStats,p.stats])); }
const full={events:api.cloneJSON(events),activeEventId:'e6'};
const base=stats(api.cloneJSON(full));
ctx.eventRegistry=api.cloneJSON(full); const cands=api.archiveCandidates().map(e=>e.id);
ok(cands.length===5&&!cands.includes('e5')&&!cands.includes('e6'),'kandidat arsip = 5 dari 6 event selesai (e5 terbaru & e6 aktif tetap utuh) (e5 terbaru & e6 aktif tetap utuh): '+cands);
const arch=api.cloneJSON(full); arch.events.forEach(e=>{ if(cands.includes(e.id)) e.archived=true; });
const compact=api.compactRegistryForWrite(arch);
ok(stats(api.cloneJSON(compact))===base,'statistik karier & statistik event IDENTIK antara registry penuh dan registry dengan stub arsip');
const a=JSON.stringify(full).length,b=JSON.stringify(compact).length; console.log('  ukuran registry: penuh '+a+' B -> stub '+b+' B ('+(100-b/a*100).toFixed(1)+'% lebih kecil)');
ok(b<a,'registry mengecil setelah 5 dari 7 event diarsipkan');
ok(compact.events.every(e=>!e.archived||(!e.attendance&&e.snapshot&&e.snapshot.matchesHistory.length===15&&e.snapshot.activeMatches.length===0)),'stub: tanpa attendance, riwayat 15 match, activeMatches kosong');
ok(JSON.stringify(api.compactRegistryForWrite(compact))===JSON.stringify(compact),'compact idempoten (stub dikompak ulang tidak berubah)');
const e0=compact.events.find(e=>e.id==='e0'); ok(['id','name','mode','status','date','updatedAt'].every(k=>e0[k]===full.events[0][k]),'metadata event (id/nama/mode/status/tanggal/updatedAt) terjaga di stub');
// hydrate round-trip: isi arsip = ev penuh; setelah hydrate lalu kompak lagi => sama dengan stub semula
const hyd=Object.assign({},api.cloneJSON(full.events[0]),{archived:true,_hydrated:true}); const re=api.compactRegistryForWrite({events:[hyd]}).events[0];
ok(JSON.stringify(re)===JSON.stringify(e0),'hydrate lalu kompak ulang menghasilkan stub yang sama persis (tidak ada drift)');
// keepHydrated
const oldReg={events:[hyd]}, newReg=api.cloneJSON({events:[compact.events[0]]}); api.keepHydrated(newReg,oldReg);
ok(newReg.events[0]._hydrated===true&&newReg.events[0].snapshot.matchesHistory[0].teamA[0].lastPartners!==undefined,'keepHydrated mempertahankan event yang sedang dibuka penuh');
process.exit(fail?1:0);
