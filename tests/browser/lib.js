// Pustaka uji browser ASLI: index.html sungguhan dijalankan di Chromium; hanya jaringan yang ditiru.
// supabase-js diganti shim kecil yang meneruskan setiap query ke Postgres UJI LOKAL (BUKAN Production) lewat jembatan Node.
const { Client } = require('/home/claude/v2-remote/tests/node_modules/pg');
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const os = require('os');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const JC = ['players', 'matches_history', 'active_matches', 'finance_transactions', 'finance_settings', 'rr_teams', 'rr_matches', 'rr_settings', 'rr_bracket'];
const ISO = `to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"')`;
const SHIM = `(function(){ const call=op=>window.__sb(op);
 class QB{ constructor(t){this.t=t;this.f=[];this.op='select';} select(c){ if(this.op==='update'||this.op==='upsert'||this.op==='delete') this.ret=c||'*'; else this.cols=c||'*'; return this; }
  update(p){this.op='update';this.patch=p;return this;} upsert(p){this.op='upsert';this.patch=p;return this;} delete(){this.op='delete';return this;}
  eq(c,v){this.f.push(['eq',c,v]);return this;} is(c,v){this.f.push(['is',c,v]);return this;} single(){this.one='single';return this;} maybeSingle(){this.one='maybe';return this;}
  then(a,b){ return call({t:this.t,op:this.op,cols:this.cols,patch:this.patch,f:this.f,one:this.one,ret:this.ret}).then(a,b); } }
 const chan=()=>{ const ch={on(){return ch;},subscribe(cb){ try{ cb&&cb('SUBSCRIBED'); }catch(e){} return ch;},track(){return Promise.resolve();},untrack(){},presenceState(){return {};},unsubscribe(){} }; return ch; };
 window.supabase={ createClient(){ return { from:t=>new QB(t), rpc:(fn,args)=>call({rpc:fn,args}),
   auth:{ getSession:async()=>({data:{session:{access_token:'x',user:{id:'u1',email:'aurasportsclub@aura-manager.app'}}}}), onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};}, signOut:async()=>({error:null}), signInWithPassword:async()=>({data:{session:{}},error:null}), getUser:async()=>({data:{user:{id:'u1'}}}) },
   channel:chan, removeChannel(){}, getChannels(){return [];} }; } }; })();`;
class Lab {
  constructor({ db, html, profile }) { this.db = db; this.htmlSrc = html; this.profile = profile || { rtt: 0 }; this.pages = []; this.faults = []; this.oplog = []; this.dialogs = []; this.errors = []; this.t0 = Date.now(); }
  async start() {
    this.pg = new Client({ host: '/tmp/pgtest', port: 55432, user: 'postgres', database: this.db }); await this.pg.connect();
    await this.pg.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ email: 'aurasportsclub@aura-manager.app' })]);
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurabr-')); const root = path.resolve(__dirname, '../..');
    for (const f of ['mobile-responsive.js', 'mobile-responsive.css', 'manifest.webmanifest']) if (fs.existsSync(root + '/' + f)) fs.copyFileSync(root + '/' + f, this.dir + '/' + f);
    fs.writeFileSync(this.dir + '/index.html', this.htmlSrc); this.url = 'file://' + this.dir + '/index.html';
    this.browser = await chromium.launch();
  }
  log(dev, d) { this.oplog.push({ t: Date.now() - this.t0, dev, d }); }
  addFault(f) { const o = { remaining: 1, mode: 'request-lost', ...f }; this.faults.push(o); return o; }
  clearFaults() { this.faults = []; }
  fault(dev, desc) { for (const f of this.faults) if (f.remaining > 0 && (f.dev === undefined || f.dev === dev) && f.match(desc)) { f.remaining--; f.hit = (f.hit || 0) + 1; return f; } return null; }
  async newDevice() {
    const idx = this.pages.length; const ctx = await this.browser.newContext(); const page = await ctx.newPage(); this.pages.push(page); page.idx = idx;
    await ctx.route(/^https?:\/\//, r => { const u = r.request().url(); if (/supabase-js/.test(u)) return r.fulfill({ status: 200, contentType: 'application/javascript', body: SHIM });
      const ct = r.request().resourceType() === 'script' ? 'application/javascript' : (r.request().resourceType() === 'stylesheet' ? 'text/css' : 'text/plain'); return r.fulfill({ status: 200, contentType: ct, body: '' }); });
    page.on('dialog', d => { this.dialogs.push({ dev: idx, type: d.type(), msg: d.message().slice(0, 160), t: Date.now() - this.t0 }); d.accept(); });
    page.on('pageerror', e => this.errors.push({ dev: idx, e: String(e).slice(0, 200) }));
    page.on('console', m => { if (m.type() === 'error') this.errors.push({ dev: idx, c: m.text().slice(0, 200) }); });
    await page.exposeFunction('__sb', op => this.exec(idx, op));
    return page;
  }
  async boot(page) { await page.goto(this.url); await page.waitForFunction(() => typeof stateLoaded !== 'undefined' && stateLoaded === true && !document.getElementById('splashScreen'), null, { timeout: 30000 }).catch(async () => { await sleep(1500); }); await sleep(800); }
  async exec(dev, op) {
    if (this.profile.rtt) await sleep(this.profile.rtt / 2);
    const desc = op.rpc ? 'RPC ' + op.rpc : `${op.op.toUpperCase()} ${op.t}` + (op.t === 'sport_manager_state' && op.op === 'select' ? ' [' + String(op.cols).slice(0, 30) + ']' : '') + (op.t === 'sm_event_archive' ? ' ' + JSON.stringify((op.f || []).map(x => x[2])).slice(0, 40) : '');
    const f = this.fault(dev, desc); const lost = { data: null, error: { message: 'TypeError: Failed to fetch', code: '' } };
    if (f && f.mode === 'request-lost') { this.log(dev, desc + '  >>> PERMINTAAN HILANG (tidak sampai server)'); return lost; }
    if (f && f.mode === 'hold') { this.log(dev, desc + '  >>> DITAHAN (gate)'); f.held = true; await f.gate; this.log(dev, desc + '  >>> DILEPAS'); }
    let res; try { res = await this._exec(dev, op); } catch (e) { res = { data: null, error: { message: e.message, code: e.code } }; }
    this.log(dev, desc + (res.error ? '  ERR ' + res.error.message.slice(0, 50) : '  ok' + (res._n !== undefined ? ' baris=' + res._n : '')));
    if (f && f.mode === 'response-lost') { this.log(dev, desc + '  >>> RESPON HILANG (server sudah memproses)'); return lost; }
    if (this.profile.rtt) await sleep(this.profile.rtt / 2); delete res._n; return res;
  }
  async _exec(dev, op) {
    const pg = this.pg;
    if (op.rpc) { const M = { sm_lock_acquire: ['select sm_lock_acquire($1,$2) r', ['p_holder', 'p_ttl_ms']], sm_lock_release: ['select sm_lock_release($1) r', ['p_holder']] }; const m = M[op.rpc]; if (!m) return { data: null, error: { message: 'rpc tidak ditiru: ' + op.rpc, code: 'PGRST202' } };
      const r = await pg.query(m[0], m[1].map(k => op.args[k])); return { data: r.rows[0].r, error: null }; }
    if (op.t === 'aura_members') return { data: { user_id: 'u1', active: true }, error: null };
    if (op.t === 'sm_court_score') { const r = await pg.query('select * from sm_court_score'); r.rows.forEach(x => x.updated_at = new Date(x.updated_at).toISOString()); return { data: op.one ? (r.rows[0] || null) : r.rows, error: null }; }
    if (op.t === 'sm_event_archive') { const id = (op.f.find(x => x[1] === 'event_id') || [])[2];
      if (op.op === 'select') { const r = await pg.query('select data from sm_event_archive where event_id=$1', [id]); return { data: op.one ? (r.rows[0] || null) : r.rows, error: null, _n: r.rowCount }; }
      if (op.op === 'upsert') { const r = await pg.query('insert into sm_event_archive(event_id,data) values($1,$2::jsonb) on conflict (event_id) do update set data=excluded.data, archived_at=now()', [op.patch.event_id, JSON.stringify(op.patch.data)]); return { data: null, error: null, _n: r.rowCount }; }
      if (op.op === 'delete') { const r = await pg.query('delete from sm_event_archive where event_id=$1', [id]); return { data: null, error: null, _n: r.rowCount }; } }
    if (op.t === 'sport_manager_state') {
      if (op.op === 'select') { let cols = op.cols === '*' ? ['id', 'updated_at'].concat(JC, ['rr_phase']) : String(op.cols).split(',').map(s => s.trim()); cols = [...new Set(cols)];
        const r = await pg.query(`select ${cols.map(c => c === 'updated_at' ? ISO + ' as updated_at' : c).join(',')} from sport_manager_state where id=1`); return { data: r.rows[0], error: null }; }
      if (op.op === 'update') { const sets = [], p = []; for (const [k, v] of Object.entries(op.patch)) { if (k === 'updated_at') sets.push(`updated_at=$${p.push(v)}::timestamptz`); else if (k === 'rr_phase') sets.push(`rr_phase=$${p.push(v)}`); else sets.push(`${k}=$${p.push(JSON.stringify(v))}::jsonb`); }
        let where = 'id=1'; for (const [k, c, v] of op.f) { if (c === 'id') continue; if (k === 'eq') where += ` and ${c}=$${p.push(v)}::timestamptz`; else where += ` and ${c} is null`; }
        const r = await pg.query(`update sport_manager_state set ${sets.join(',')} where ${where} returning id, ${ISO} as updated_at`, p);
        if (r.rowCount === 1 && !this.noNotify) { const up = r.rows[0].updated_at; this.pages.forEach((pg2, j) => { if (j !== dev) setTimeout(() => pg2.evaluate(`(function(){ try{ if(lastSyncedRow&&lastSyncedRow.updated_at===${JSON.stringify(up)}) return; requestRefresh(); }catch(e){} })()`).catch(() => {}), 150); }); }
        return { data: r.rows, error: null, _n: r.rowCount }; } }
    return { data: null, error: { message: 'op tidak ditiru: ' + JSON.stringify(op).slice(0, 80) } };
  }
  async stop() { try { await this.browser.close(); } catch (e) {} try { await this.pg.end(); } catch (e) {} try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch (e) {} }
}
module.exports = { Lab, sleep };
