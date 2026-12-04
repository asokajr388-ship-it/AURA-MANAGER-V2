// Uji alur browser ASLI untuk arsip event (2C) di atas perbaikan 2A. DB uji lokal; index.html sungguhan di Chromium.
const { Lab, sleep } = require('./lib'); const fx = require('./fixture'); const fs = require('fs'); const { execSync } = require('child_process');
const SRC = fs.readFileSync(process.env.INDEX || (__dirname + '/../../index.html'), 'utf8'); const ON = SRC.replace('const ARCHIVE_ENABLED = false;', 'const ARCHIVE_ENABLED = true;'); const OFF = SRC;
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null; const DBN = process.env.DB || 'br2';
const res = []; const chk = (g, n, ok, d) => { res.push({ g, n, ok }); console.log((ok ? 'LULUS ' : 'GAGAL ') + '[' + g + '] ' + n + (d ? '  [' + String(d).slice(0, 220) + ']' : '')); };
const canon = v => Array.isArray(v) ? v.map(canon) : (v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).filter(k => v[k] !== undefined && k !== '_hydrated').sort().map(k => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const norm = s => String(s).replace(/\s+/g, ' ').trim();
const FIX = { oldEvents: 4, matchesPerOld: 12, curMatches: 5 };
async function mk(html, prof) { execSync(`/tmp/startpg.sh >/dev/null 2>&1; /tmp/mkdb2.sh ${DBN}`); const lab = new Lab({ db: DBN, html, profile: prof }); await lab.start(); lab.fx = fx.build(FIX); await fx.seed(lab.pg, lab.fx); return lab; }
async function settle(lab, p, quiet = 700) { for (let i = 0; i < 200; i++) { const idle = await p.evaluate(() => (typeof _writeQueued === 'number' ? _writeQueued === 0 : true) && !saveInFlight).catch(() => true); const n0 = lab.oplog.length; await sleep(quiet); if (idle && lab.oplog.length === n0) return true; } return false; }
const evJs = (id) => `eventRegistry.events.find(e=>e.id==='${id}')`;
async function shot(p) { return p.evaluate(() => ({ ws: (document.getElementById('eventWorkspace-match') || {}).innerText || '', mgr: (document.getElementById('eventManager-match') || {}).innerText || '' })).then(x => ({ ws: norm(x.ws), mgr: norm(x.mgr) })); }
const cards = p => p.evaluate(() => { const o = {}; document.querySelectorAll('#eventManager-match [onclick*="selectEvent"]').forEach(el => { const m = /selectEvent\('match','([^']+)'/.exec(el.getAttribute('onclick') || ''); if (m && !o[m[1]]) { const c = el.closest('.event-card') || el; o[m[1]] = c.innerText.replace(/\s+/g, ' ').trim(); } }); return o; });
const career = p => p.evaluate(() => JSON.stringify(players.map(q => [q.id, q.careerStats])));
const dbRow = async lab => (await lab.pg.query('select rr_settings, length(rr_settings::text) sz, to_char(updated_at,\'YYYY-MM-DD HH24:MI:SS.US\') u from sport_manager_state where id=1')).rows[0];
const arch = async lab => Object.fromEntries((await lab.pg.query('select event_id, data from sm_event_archive')).rows.map(r => [r.event_id, r.data]));
async function recon(lab) { const r = await dbRow(lab), a = await arch(lab), o = {}; for (const e of r.rr_settings.__eventRegistry.events) o[e.id] = e.archived ? a[e.id] : e; return { o, row: r, a }; }
const run = (g) => !ONLY || ONLY.includes(g);

(async () => {
  let base = {}, careerDel;
  // ================= BASELINE (arsip MATI = kode asli): tampilan & statistik acuan =================
  if (run('normal')) {
    const lab0 = await mk(OFF); const p = await lab0.newDevice(); await lab0.boot(p);
    base.career = await career(p); base.cards = {}; base.ev = {}; await p.evaluate(() => finishCurrentEvent()); await settle(lab0, p, 700); base.careerFin = await career(p);
    for (const e of lab0.fx.events.slice(0, 4)) { await p.evaluate(id => selectEvent('match', id), e.id); await settle(lab0, p, 300); base.ev[e.id] = await shot(p); await p.evaluate(() => backToEventList()); await settle(lab0, p, 300); }
    base.cards = await cards(p); base.cardsFin = base.cards; base.preEvents = await p.evaluate(() => JSON.parse(JSON.stringify(eventRegistry.events)));
    await p.evaluate(() => deleteEvent('evt-1')); await settle(lab0, p, 500); careerDel = await career(p);
    chk('baseline', 'tampilan semua event & statistik karier terekam dari kode asli (arsip mati)', Object.keys(base.ev).length === 4 && !!base.career, 'kartu=' + Object.keys(base.cards).length);
    await lab0.stop();
  }
  // ================= ALUR NORMAL (arsip HIDUP) =================
  if (run('normal')) {
    const lab = await mk(ON); const A = await lab.newDevice(); await lab.boot(A);
    const pre = await A.evaluate(() => JSON.parse(JSON.stringify(eventRegistry.events))); const row0 = await dbRow(lab);
    chk('normal', 'boot: event dimuat penuh (belum ada stub), statistik karier sama dengan baseline awal', pre.every(e => !e.archived) && (await career(A)) === base.career);
    // 1. event selesai -> arsip otomatis
    lab.oplog.length = 0; await A.evaluate(() => finishCurrentEvent()); await settle(lab, A, 900);
    const r1 = await recon(lab); const stubs = r1.row.rr_settings.__eventRegistry.events.filter(e => e.archived).map(e => e.id).sort();
    chk('normal', '1. selesai event: 4 event lama otomatis diarsipkan (stub di baris utama), event terbaru tetap penuh', JSON.stringify(stubs) === '["evt-0","evt-1","evt-2","evt-3"]', stubs.join(','));
    chk('normal', '1. isi arsip IDENTIK dengan event asli sebelum diarsipkan (semua field, tidak ada yang hilang)', ['evt-0', 'evt-1', 'evt-2', 'evt-3'].every(id => same(r1.a[id], pre.find(e => e.id === id))), 'baris arsip=' + Object.keys(r1.a).length);
    chk('normal', '1. ukuran baris utama mengecil', r1.row.sz < row0.sz, Math.round(row0.sz / 1024) + ' KB -> ' + Math.round(r1.row.sz / 1024) + ' KB');
    const iUp = lab.oplog.map((x, i) => /UPSERT sm_event_archive.* ok/.test(x.d) ? i : -1).filter(i => i >= 0); const lastUp = Math.max(...iUp);
    const iStubUpd = lab.oplog.findIndex((x, i) => i > lastUp && /UPDATE sport_manager_state.* ok/.test(x.d));
    chk('normal', '1. urutan aman: SEMUA salinan arsip terkonfirmasi SEBELUM baris utama dikecilkan', iUp.length >= 4 && iStubUpd > lastUp, 'upsert@' + iUp.join(',') + ' stubUpdate@' + iStubUpd);
    chk('normal', '1. statistik karier setelah selesai+arsip IDENTIK dengan kode asli (arsip mati) setelah selesai', (await career(A)) === base.careerFin, (await career(A)).slice(0,160) + ' <> ' + base.careerFin.slice(0,160));
    // 2. pilih event diarsipkan (hydrate) -> tampilan identik, bukan stub
    await A.evaluate(() => selectEvent('match', 'evt-1')); await settle(lab, A, 700); const s2 = await shot(A);
    const st2 = await A.evaluate(() => { const e = activeEvent(); return { id: e && e.id, hyd: !!(e && e._hydrated), hasNames: !!(e && e.snapshot.matchesHistory[0].teamA[0].name), n: e ? e.snapshot.matchesHistory.length : -1 }; });
    chk('normal', '2. pilih event terarsip: dimuat penuh dari arsip (nama pemain ada, 12 match), bukan stub', st2.id === 'evt-1' && st2.hyd && st2.hasNames && st2.n === 12, JSON.stringify(st2));
    chk('normal', '2. tampilan layar event terarsip IDENTIK dengan tampilan kode asli', s2.ws === base.ev['evt-1'].ws && s2.mgr === base.ev['evt-1'].mgr, s2.ws === base.ev['evt-1'].ws ? '' : 'beda: ' + s2.ws.slice(0, 80) + ' vs ' + base.ev['evt-1'].ws.slice(0, 80));
    // event yang sedang dibuka tidak berubah jadi stub walau ada save berikutnya
    await A.evaluate(() => persistStateOnly()); await settle(lab, A, 700); const s2b = await shot(A); const r2 = await recon(lab);
    chk('normal', '2. event yang sedang dibuka TIDAK menjadi stub di layar setelah save berikutnya', s2b.ws === s2.ws && (await A.evaluate(() => !!activeEvent()._hydrated)), '');
    chk('normal', '2. di server event itu tetap tersimpan sebagai stub + arsip utuh (tidak membengkak lagi)', r2.row.rr_settings.__eventRegistry.events.find(e => e.id === 'evt-1').archived === true && same(r2.a['evt-1'], pre.find(e => e.id === 'evt-1')));
    await A.evaluate(() => backToEventList()); await settle(lab, A, 700); const cardsA = await cards(A);
    chk('normal', '3. daftar event: kartu semua event lama identik dengan tampilan asli', ['evt-0', 'evt-1', 'evt-2', 'evt-3'].every(id => cardsA[id] === base.cardsFin[id]), ['evt-0', 'evt-1', 'evt-2', 'evt-3'].filter(id => cardsA[id] !== base.cardsFin[id]).map(id => id + ':' + cardsA[id] + ' <> ' + base.cardsFin[id]).join(' | '));
    // 3. refresh halaman
    await A.reload(); await lab.boot(A); const cardsR = await cards(A);
    chk('normal', '4. refresh halaman: semua event tetap ada, kartu identik, statistik karier identik', ['evt-0', 'evt-1', 'evt-2', 'evt-3'].every(id => cardsR[id] === base.cardsFin[id]) && (await career(A)) === base.careerFin);
    // 4. device lain
    const B = await lab.newDevice(); await lab.boot(B); chk('normal', '5. device lain: statistik karier identik & event terarsip tampil di daftar', (await career(B)) === base.careerFin && Object.keys(await cards(B)).length >= 5);
    await B.evaluate(() => selectEvent('match', 'evt-2')); await settle(lab, B, 700); const sB = await shot(B);
    chk('normal', '5. device lain membuka event terarsip: tampilan identik dengan asli', sB.ws === base.ev['evt-2'].ws && sB.mgr === base.ev['evt-2'].mgr);
    await A.evaluate(() => { players[0].name = 'Pemain A (diubah di device lain)'; return saveData(); }); await settle(lab, A, 1200); await settle(lab, B, 900);
    chk('normal', '5. device B tetap menampilkan event terbuka PENUH (bukan stub) setelah device A menyimpan & B refresh', await B.evaluate(() => { const e = activeEvent(); return !!(e && e.id === 'evt-2' && e._hydrated && e.snapshot.matchesHistory[0].teamA[0].name); }));
    chk('normal', '5. perubahan device A (nama member) sampai ke device B', await B.evaluate(() => players[0].name.includes('diubah di device lain')));
    // 5. buka kembali (reopen) di B
    await B.evaluate(() => reopenEvent('evt-2')); await settle(lab, B, 900); const r3 = await recon(lab); const e2 = r3.row.rr_settings.__eventRegistry.events.find(e => e.id === 'evt-2');
    chk('normal', '6. buka kembali event terarsip: status ongoing, kembali PENUH di baris utama, data identik', e2 && !e2.archived && e2.status === 'ongoing' && same(e2.snapshot.matchesHistory, pre.find(e => e.id === 'evt-2').snapshot.matchesHistory), e2 && ('archived=' + e2.archived + ' status=' + e2.status));
    // 6. hapus event terarsip di A
    await A.evaluate(() => { const e = activeEvent(); }); await A.evaluate(() => backToEventList()); await settle(lab, A, 700);
    lab.oplog.length = 0; await A.evaluate(() => deleteEvent('evt-1')); await settle(lab, A, 1200); const r4 = await recon(lab);
    chk('normal', '7. hapus event terarsip: hilang dari baris utama DAN dari arsip', !r4.o['evt-1'] && !('evt-1' in r4.a), Object.keys(r4.o).join(','));
    const iU = lab.oplog.findIndex(x => /UPDATE sport_manager_state.* ok/.test(x.d)), iV = lab.oplog.findIndex((x, i) => i > iU && /SELECT sport_manager_state \[rr_settings/.test(x.d)), iD = lab.oplog.findIndex(x => /DELETE sm_event_archive.* ok/.test(x.d));
    chk('normal', '7. urutan aman: hapus state utama -> baca ulang & verifikasi -> BARU hapus arsip', iU >= 0 && iV > iU && iD > iV, `update@${iU} verifikasi@${iV} hapusArsip@${iD}`);
    chk('normal', '7. statistik karier setelah hapus IDENTIK dengan kode asli (arsip mati)', (await career(A)) === careerDel);
    const C = await lab.newDevice(); await lab.boot(C); const cc = await cards(C);
    chk('normal', '8. device lain setelah hapus: evt-1 tidak muncul, event lain utuh', !cc['evt-1'] && cc['evt-0'] && cc['evt-3'] && (await career(C)) === careerDel);
    chk('normal', 'tanpa error JavaScript tak terduga di halaman', lab.errors.filter(e => !/ERR_FILE_NOT_FOUND|Failed to load resource/.test(e.c || e.e || '')).length === 0, JSON.stringify(lab.errors.filter(e => !/ERR_FILE_NOT_FOUND|Failed to load resource/.test(e.c || e.e || '')).slice(0, 3)));
    await lab.stop();
  }
  // ================= KONEKSI TERPUTUS =================
  const pre = async (lab, A) => { await lab.boot(A); return A.evaluate(() => JSON.parse(JSON.stringify(eventRegistry.events))); };
  const allIntact = async (lab, orig, ids) => { const r = await recon(lab); return ids.every(id => r.o[id] && same(r.o[id], orig.find(e => e.id === id))); };
  if (run('d1')) { // hydrate terputus
    const lab = await mk(ON); const A = await lab.newDevice(); const o = await pre(lab, A); await A.evaluate(() => finishCurrentEvent()); await settle(lab, A, 900);
    const u0 = (await dbRow(lab)).u; for (const mode of ['request-lost', 'response-lost']) {
      lab.addFault({ mode, match: d => /SELECT sm_event_archive/.test(d) }); const dl = lab.dialogs.length; await A.evaluate(() => selectEvent('match', 'evt-1')); await settle(lab, A, 600);
      const st = await A.evaluate(() => { const e = eventRegistry.events.find(x => x.id === 'evt-1'); return { active: eventRegistry.activeEventId, stub: e.archived && !e._hydrated, hasSnap: !!(e.snapshot.matchesHistory[0] && e.snapshot.matchesHistory[0].teamA[0].name) }; });
      chk('d1/' + mode, 'hydrate terputus: pengguna diberi pesan, event TIDAK rusak (tetap stub), tidak ada event terbuka setengah jalan', lab.dialogs.length > dl && /Gagal memuat/.test(lab.dialogs[lab.dialogs.length - 1].msg) && st.active === null && st.stub, JSON.stringify(st) + ' dialog=' + (lab.dialogs.slice(-1)[0] || {}).msg);
      chk('d1/' + mode, 'hydrate terputus: server tidak berubah sama sekali', (await dbRow(lab)).u === u0); lab.clearFaults();
    }
    await A.evaluate(() => selectEvent('match', 'evt-1')); await settle(lab, A, 700);
    chk('d1', 'coba lagi setelah koneksi pulih: berhasil, event penuh', await A.evaluate(() => { const e = activeEvent(); return !!(e && e.id === 'evt-1' && e._hydrated && e.snapshot.matchesHistory[0].teamA[0].name); }));
    chk('d1', 'seluruh data event utuh di server', await allIntact(lab, o, ['evt-0', 'evt-1', 'evt-2', 'evt-3'])); await lab.stop(); }
  if (run('d2')) { // upsert arsip terputus (permintaan hilang & respons hilang)
    for (const mode of ['request-lost', 'response-lost']) {
      const lab = await mk(ON); const A = await lab.newDevice(); const o = await pre(lab, A); lab.addFault({ mode, remaining: 99, match: d => /UPSERT sm_event_archive/.test(d) });
      await A.evaluate(() => finishCurrentEvent()); await settle(lab, A, 1000); let r = await recon(lab);
      chk('d2/' + mode, 'upsert arsip gagal: TIDAK ada event yang dijadikan stub (semua tetap penuh di baris utama)', r.row.rr_settings.__eventRegistry.events.every(e => !e.archived), 'arsip=' + Object.keys(r.a).length);
      chk('d2/' + mode, 'upsert arsip gagal: semua data event utuh', await allIntact(lab, o, ['evt-0', 'evt-1', 'evt-2', 'evt-3']));
      chk('d2/' + mode, 'aplikasi tetap berfungsi (tanpa antrean tulis menggantung)', await settle(lab, A, 500) && (await A.evaluate(() => _writeQueued)) === 0);
      lab.clearFaults(); const n = await A.evaluate(() => archiveFinishedEvents()); await settle(lab, A, 900); r = await recon(lab);
      chk('d2/' + mode, 'koneksi pulih: pengarsipan ulang berhasil, tanpa duplikat, data identik', n === 4 && Object.keys(r.a).length === 4 && await allIntact(lab, o, ['evt-0', 'evt-1', 'evt-2', 'evt-3']), 'diarsipkan=' + n); await lab.stop(); } }
  if (run('d3')) { // simpan state terputus SETELAH arsip berhasil
    for (const mode of ['request-lost', 'response-lost']) {
      const lab = await mk(ON); const A = await lab.newDevice(); const o = await pre(lab, A);
      lab.addFault({ mode, remaining: mode === 'request-lost' ? 40 : 1, match: d => /UPDATE sport_manager_state/.test(d) && lab.oplog.filter(x => /UPSERT sm_event_archive.* ok/.test(x.d)).length >= 4 });
      lab.oplog.length = 0; await A.evaluate(() => finishCurrentEvent()); await settle(lab, A, 1500); let r = await recon(lab);
      if (mode === 'request-lost') {
        chk('d3/' + mode, 'simpan stub terputus: baris utama MASIH PENUH (tidak ada stub tanpa arsip) & arsip sudah ada (aman, duplikat sementara)', r.row.rr_settings.__eventRegistry.events.filter(e => e.id !== 'evt-4').every(e => !e.archived) && Object.keys(r.a).length === 4, 'arsip=' + Object.keys(r.a).length);
        chk('d3/' + mode, 'semua data event utuh saat terputus', await allIntact(lab, o, ['evt-0', 'evt-1', 'evt-2', 'evt-3']));
        await A.reload(); await lab.boot(A); chk('d3/' + mode, 'refresh saat terputus: semua event termuat penuh dari baris utama (tidak ada stub)', await A.evaluate(() => eventRegistry.events.every(e => !e.archived)));
        lab.clearFaults(); await A.evaluate(() => archiveFinishedEvents()); await settle(lab, A, 1200); r = await recon(lab);
        chk('d3/' + mode, 'koneksi pulih: arsip diulang (idempoten) lalu stub tersimpan; data identik', r.row.rr_settings.__eventRegistry.events.filter(e => e.archived).length === 4 && await allIntact(lab, o, ['evt-0', 'evt-1', 'evt-2', 'evt-3']));
      } else {
        chk('d3/' + mode, 'respons simpan hilang (server sudah menyimpan): hasil akhir konsisten, data identik, tidak ada event hilang', await allIntact(lab, o, ['evt-0', 'evt-1', 'evt-2', 'evt-3']), 'stub=' + r.row.rr_settings.__eventRegistry.events.filter(e => e.archived).length + ' arsip=' + Object.keys(r.a).length);
        chk('d3/' + mode, 'antrean tulis tidak menggantung', (await A.evaluate(() => _writeQueued)) === 0); }
      await lab.stop(); } }
  if (run('d4')) { // hapus event terarsip: state utama gagal tersimpan / verifikasi gagal
    const lab = await mk(ON); const A = await lab.newDevice(); const o = await pre(lab, A); await A.evaluate(() => finishCurrentEvent()); await settle(lab, A, 1000);
    const f = lab.addFault({ remaining: 40, match: d => /UPDATE sport_manager_state/.test(d) }); await A.evaluate(() => deleteEvent('evt-1')); await settle(lab, A, 1500); let r = await recon(lab);
    chk('d4/persist-gagal', 'hapus + simpan state terputus: baris ARSIP DIPERTAHANKAN (event masih bisa dipulihkan)', 'evt-1' in r.a && same(r.a['evt-1'], o.find(e => e.id === 'evt-1')), 'arsip evt-1 ada=' + ('evt-1' in r.a));
    chk('d4/persist-gagal', 'hapus + simpan state terputus: event masih ada di baris utama server (stub)', !!r.row.rr_settings.__eventRegistry.events.find(e => e.id === 'evt-1'));
    lab.clearFaults(); await A.reload(); await lab.boot(A); await A.evaluate(() => selectEvent('match', 'evt-1')); await settle(lab, A, 800);
    chk('d4/persist-gagal', 'setelah refresh event itu masih bisa dibuka penuh dari arsip', await A.evaluate(() => { const e = activeEvent(); return !!(e && e.id === 'evt-1' && e.snapshot.matchesHistory[0].teamA[0].name); })); await lab.stop(); }
  if (run('d5')) { // verifikasi pasca-hapus gagal dibaca
    const lab = await mk(ON); const A = await lab.newDevice(); const o = await pre(lab, A); await A.evaluate(() => finishCurrentEvent()); await settle(lab, A, 1000);
    lab.addFault({ remaining: 1, match: d => /SELECT sport_manager_state \[rr_settings/.test(d) }); await A.evaluate(() => deleteEvent('evt-1')); await settle(lab, A, 1200); const r = await recon(lab);
    chk('d5/verifikasi-gagal', 'verifikasi hapus terputus: baris arsip DIPERTAHANKAN (tidak dihapus tanpa bukti)', 'evt-1' in r.a);
    chk('d5/verifikasi-gagal', 'event sudah terhapus di baris utama; event lain utuh', !r.o['evt-1'] || r.row.rr_settings.__eventRegistry.events.every(e => e.id !== 'evt-1'));
    chk('d5/verifikasi-gagal', 'data event lain utuh', await allIntact(lab, o, ['evt-0', 'evt-2', 'evt-3'])); await lab.stop(); }
  if(run('d6')) { // hydrate lambat + registry diganti salinan baru (refresh device lain) selama unduhan berjalan
    const lab = await mk(ON); const A = await lab.newDevice(); const o = await pre(lab, A); await A.evaluate(() => finishCurrentEvent()); await settle(lab, A, 900);
    const r = await A.evaluate(async () => { const old = eventRegistry.events.find(e => e.id === 'evt-1'); const pr = selectEvent('match', 'evt-1');
      eventRegistry = JSON.parse(JSON.stringify(eventRegistry));   // meniru refresh: objek event diganti semuanya
      await pr; const live = eventRegistry.events.find(e => e.id === 'evt-1'); const act = activeEvent();
      return { liveHyd: !!live._hydrated, liveFull: !!live.attendance && live.snapshot.matchesHistory.length === 12, active: eventRegistry.activeEventId, sameObj: act === live, oldDetached: old !== live }; });
    chk('d6', 'registry diganti saat unduhan arsip berjalan: event hidup tetap terisi penuh & menjadi event aktif (bukan stub)', r.liveHyd && r.liveFull && r.active === 'evt-1' && r.sameObj && r.oldDetached, JSON.stringify(r)); await lab.stop(); }
  const bad = res.filter(x => !x.ok); console.log(`\nTOTAL ${res.length - bad.length}/${res.length} lulus`); process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
