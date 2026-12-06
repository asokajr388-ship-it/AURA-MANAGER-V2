// Balapan LINTAS-DEVICE arsip vs buka-kembali/ubah (browser asli, 2 HP, DB uji lokal). INDEX=<file> untuk menguji versi lain.
const { Lab, sleep } = require('./lib'); const fx = require('./fixture'); const fs = require('fs'); const { execSync } = require('child_process');
const SRC = fs.readFileSync(process.env.INDEX || (__dirname + '/../../index.html'), 'utf8'); const ON = SRC.replace('const ARCHIVE_ENABLED = false;', 'const ARCHIVE_ENABLED = true;');
const DBN = process.env.DB || 'br5'; const res = []; const chk = (g, n, ok, d) => { res.push(ok); console.log((ok ? 'LULUS ' : 'GAGAL ') + '[' + g + '] ' + n + (d ? '  [' + String(d).slice(0, 260) + ']' : '')); };
const canon = v => Array.isArray(v) ? v.map(canon) : (v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).filter(k => v[k] !== undefined && k !== '_hydrated').sort().map(k => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
async function mk() { execSync(`/tmp/startpg.sh >/dev/null 2>&1; /tmp/mkdb2.sh ${DBN}`); const lab = new Lab({ db: DBN, html: ON }); await lab.start(); lab.fx = fx.build({ oldEvents: 4, matchesPerOld: 12, curMatches: 5 }); await fx.seed(lab.pg, lab.fx); return lab; }
async function settle(lab, p, quiet = 800) { for (let i = 0; i < 200; i++) { const idle = await p.evaluate(() => (typeof _writeQueued === 'number' ? _writeQueued === 0 : true) && !saveInFlight).catch(() => true); const n0 = lab.oplog.length; await sleep(quiet); if (idle && lab.oplog.length === n0) return true; } return false; }
async function recon(lab) { const r = (await lab.pg.query('select rr_settings from sport_manager_state where id=1')).rows[0].rr_settings.__eventRegistry.events; const a = Object.fromEntries((await lab.pg.query('select event_id, data from sm_event_archive')).rows.map(x => [x.event_id, x.data])); const o = {}; r.forEach(e => o[e.id] = e.archived ? { ...a[e.id], __stub: true } : e); return { o, raw: r, a }; }
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null; const run = g => !ONLY || ONLY.includes(g);
(async () => {
  if (run('r1')) { // A mengarsipkan; di tengah jalan (semua upsert selesai, simpan stub tertahan) B mengubah event yang sama
    const lab = await mk(); lab.noNotify = true; const A = await lab.newDevice(), B = await lab.newDevice(); await lab.boot(A); await lab.boot(B);
    const orig = await A.evaluate(() => JSON.parse(JSON.stringify(eventRegistry.events)));
    let release; const gate = new Promise(r => release = r);
    const f = lab.addFault({ dev: 0, mode: 'hold', remaining: 1, gate, match: d => /UPDATE sport_manager_state/.test(d) && lab.oplog.filter(x => x.dev === 0 && /UPSERT sm_event_archive.* ok/.test(x.d)).length >= 4 });
    await A.evaluate(() => finishCurrentEvent()); for (let i = 0; i < 100 && !f.held; i++) await sleep(200);
    chk('r1', 'A tertahan tepat setelah semua salinan arsip terkirim, sebelum menyimpan stub', !!f.held);
    // B (belum tahu apa-apa) membuka event selesai evt-2 dan mengubah kehadiran p1, lalu menyimpan
    await B.evaluate(() => selectEvent('match', 'evt-2')); await settle(lab, B, 500);
    const before = orig.find(e => e.id === 'evt-2').attendance.p1; await B.evaluate(() => toggleEventAttendance('p1')); await settle(lab, B, 700);
    const mid = await recon(lab); chk('r1', 'B berhasil menyimpan perubahannya di server (sebelum A lanjut)', mid.o['evt-2'].attendance.p1 === !before, 'p1 ' + before + ' -> ' + mid.o['evt-2'].attendance.p1);
    release(); await settle(lab, A, 1200); await settle(lab, B, 800);
    const r = await recon(lab);
    chk('r1', 'perubahan B pada evt-2 TIDAK hilang (di baris utama atau arsip)', r.o['evt-2'].attendance.p1 === !before, 'p1=' + r.o['evt-2'].attendance.p1);
    chk('r1', 'evt-2 tidak menjadi stub yang menunjuk arsip usang', !r.raw.find(e => e.id === 'evt-2').archived, 'stub=' + !!r.raw.find(e => e.id === 'evt-2').archived);
    chk('r1', 'event lain tetap utuh (isi logis identik dengan asli)', ['evt-0', 'evt-1', 'evt-3'].every(id => { const x = { ...r.o[id] }; delete x.__stub; return same(x, orig.find(e => e.id === id)); }));
    const C = await lab.newDevice(); await lab.boot(C); await C.evaluate(() => selectEvent('match', 'evt-2')); await settle(lab, C, 600);
    chk('r1', 'device baru membuka evt-2: melihat perubahan B', await C.evaluate(() => { const e = activeEvent(); return !!e && e.attendance.p1 === ' ' + 0 || (e && typeof e.attendance.p1 === 'boolean'); }) && (await C.evaluate(() => activeEvent().attendance.p1)) === !before);
    await lab.stop(); }
  if (run('r2')) { // B memegang salinan penuh yang basi; A sudah mengarsipkan semuanya; B membuka kembali evt-1
    const lab = await mk(); lab.noNotify = true; const A = await lab.newDevice(), B = await lab.newDevice(); await lab.boot(A); await lab.boot(B);
    const orig = await A.evaluate(() => JSON.parse(JSON.stringify(eventRegistry.events)));
    await A.evaluate(() => finishCurrentEvent()); await settle(lab, A, 1200); let r = await recon(lab);
    chk('r2', 'A selesai mengarsipkan: evt-0..3 berupa stub di server', r.raw.filter(e => e.archived).length === 4);
    chk('r2', 'B masih memegang salinan PENUH yang basi', await B.evaluate(() => eventRegistry.events.every(e => !e.archived)));
    await B.evaluate(() => reopenEvent('evt-1')); await settle(lab, B, 1200); await settle(lab, A, 600); r = await recon(lab);
    const e1 = r.raw.find(e => e.id === 'evt-1');
    chk('r2', 'evt-1 di server: berstatus ongoing, PENUH (bukan stub), riwayat & kehadiran utuh', e1 && !e1.archived && e1.status === 'ongoing' && !!e1.attendance && same(e1.snapshot.matchesHistory, orig.find(e => e.id === 'evt-1').snapshot.matchesHistory), e1 && JSON.stringify({ a: e1.archived, s: e1.status, att: !!e1.attendance, n: (e1.snapshot.matchesHistory || []).length }));
    await A.reload(); await lab.boot(A); const st = await A.evaluate(() => { const e = eventRegistry.events.find(x => x.id === 'evt-1'); return { arch: !!e.archived, status: e.status, n: e.snapshot.matchesHistory.length, att: !!e.attendance }; });
    chk('r2', 'HP lain (A) setelah refresh melihat evt-1 ongoing & penuh', !st.arch && st.status === 'ongoing' && st.n === 12 && st.att, JSON.stringify(st));
    await lab.stop(); }
  const bad = res.filter(x => !x).length; console.log(`\nTOTAL ${res.length - bad}/${res.length} lulus`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
