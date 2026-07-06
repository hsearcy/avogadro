import { chromium } from '@playwright/test';
import { spawn } from 'child_process';
const server = spawn('npx', ['vite', '--port', '5189', '--strictPort'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
page.on('pageerror', e => console.log('PAGEERROR:', e.message));
page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE:', m.text().slice(0,300)); });
await page.goto('http://127.0.0.1:5189/?profile=probe' + Date.now());
const D = () => page.evaluate(() => {
  const d = window.__THREE_GAME_DIAGNOSTICS__;
  return { frame: d?.frame, chars: d?.characterCount, battle: d?.battleActive, phase: d?.battlePhase, ans: d?.battleAnswer, coll: d?.collectionCount };
});
await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 20);
console.log('meadow:', JSON.stringify(await D()));
await page.screenshot({ path: 'shots/m-meadow.png' });

// walk into an encounter
await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__.walkToNearestWild());
await page.waitForFunction(() => window.__THREE_GAME_DIAGNOSTICS__?.battleActive, null, { timeout: 30000 });
console.log('battle started:', JSON.stringify(await D()));
await page.waitForTimeout(2200);
await page.screenshot({ path: 'shots/m-battle-moves.png' });

// play the battle to completion: always answer correctly, pick the big move
const t0 = Date.now();
let shotTaken = false;
let impactShot = false, shieldShot = false;
while (Date.now() - t0 < 120000) {
  const d = await D();
  if (!d.battle) break;
  if (d.phase === 'choose') {
    const btn = page.locator('[data-move="2"]');
    if (await btn.isVisible()) await btn.click();
  } else if ((d.phase === 'solve' || d.phase === 'defend') && d.ans !== null) {
    await page.waitForTimeout(400);
    if (!shotTaken && d.phase === 'solve') { await page.screenshot({ path: 'shots/m-solve.png' }); shotTaken = true; }
    for (const ch of String(d.ans)) {
      await page.locator(`.m-key-num >> text="${ch}"`).first().click();
      await page.waitForTimeout(120);
    }
    const wasDefend = d.phase === 'defend';
    await page.locator('.m-key-go').click();
    if (!impactShot && !wasDefend) { await page.waitForTimeout(620); await page.screenshot({ path: 'shots/m-impact.png' }); impactShot = true; }
    if (!shieldShot && wasDefend) { await page.waitForTimeout(700); await page.screenshot({ path: 'shots/m-shield.png' }); shieldShot = true; }
    await page.waitForTimeout(600);
  } else {
    await page.waitForTimeout(300);
  }
}
console.log('battle done:', JSON.stringify(await D()));
await page.waitForTimeout(1500);
await page.screenshot({ path: 'shots/m-after.png' });

// collection
await page.locator('.m-pack').click();
await page.waitForTimeout(400);
await page.screenshot({ path: 'shots/m-collection.png' });
console.log('final:', JSON.stringify(await D()));
await browser.close();
server.kill();
