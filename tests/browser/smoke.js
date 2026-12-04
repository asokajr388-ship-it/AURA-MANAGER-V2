const { Lab, sleep } = require('./lib'); const fs = require('fs'); const { execSync } = require('child_process');
(async () => {
  const DB = 'br1'; execSync(`/tmp/startpg.sh >/dev/null 2>&1; /tmp/mkdb2.sh ${DB} >/dev/null 2>&1`);
  const html = fs.readFileSync(__dirname + '/../../index.html', 'utf8');
  const lab = new Lab({ db: DB, html }); await lab.start(); const p = await lab.newDevice(); await lab.boot(p);
  console.log('stateLoaded', await p.evaluate(() => stateLoaded), 'players', await p.evaluate(() => players.length), 'events', await p.evaluate(() => eventRegistry.events.length));
  console.log('title', await p.title(), '| body len', (await p.evaluate(() => document.body.innerText)).length);
  console.log('errors', JSON.stringify(lab.errors.slice(0, 5))); console.log('oplog', lab.oplog.slice(0, 8).map(x => x.d).join(' | '));
  await lab.stop();
})().catch(e => { console.error('ERR', e); process.exit(1); });
