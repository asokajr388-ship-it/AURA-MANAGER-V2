const { Lab, sleep } = require('./lib'); const fx = require('./fixture'); const fs = require('fs'); const { execSync } = require('child_process');
(async () => {
  const DB = 'br1'; execSync(`/tmp/startpg.sh >/dev/null 2>&1; /tmp/mkdb2.sh ${DB} >/dev/null 2>&1`);
  let html = fs.readFileSync(__dirname + '/../../index.html', 'utf8').replace('const ARCHIVE_ENABLED = false;', 'const ARCHIVE_ENABLED = true;');
  const lab = new Lab({ db: DB, html }); await lab.start(); await fx.seed(lab.pg, fx.build());
  const p = await lab.newDevice(); await lab.boot(p);
  console.log('events', await p.evaluate(() => eventRegistry.events.map(e => e.id + ':' + e.status + ':' + (e.archived ? 'A' : 'F') + ':' + e.snapshot.matchesHistory.length)), 'active', await p.evaluate(() => eventRegistry.activeEventId));
  console.log('career p1', await p.evaluate(() => JSON.stringify(players[0].careerStats)), await p.evaluate(() => JSON.stringify(players[0].stats)));
  const ids = await p.evaluate(() => [...document.querySelectorAll('[id^="eventManager-"],[id^="eventWorkspace-"]')].map(e => e.id + ':' + e.innerText.length));
  console.log('containers', ids.join(' '));
  console.log('errors', JSON.stringify(lab.errors.filter(e => !/ERR_FILE_NOT_FOUND/.test(e.c || '')).slice(0, 6)));
  const txt = await p.evaluate(() => (document.getElementById('eventManager-match') || {}).innerText || 'n/a'); console.log(txt.slice(0, 400));
  await lab.stop();
})().catch(e => { console.error('ERR', e); process.exit(1); });
