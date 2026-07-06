import { chromium } from '@playwright/test';
import { spawn } from 'child_process';
const server = spawn('npx', ['vite', '--port', '5189', '--strictPort'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', e => console.log('PAGEERROR:', e.message));
page.on('console', m => { if (m.type() === 'error' && !/fetch|CONNECTION/i.test(m.text())) console.log('CONSOLE:', m.text().slice(0,200)); });
await page.goto('http://127.0.0.1:5189/?profile=roam' + Date.now());
await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 25);

// roam far: walk in +x repeatedly, confirm terrain streams
for (let leg = 1; leg <= 5; leg++) {
  await page.evaluate((d) => window.__THREE_GAME_DIAGNOSTICS__.walkTo(d, d * 0.4), leg * 14);
  await page.waitForTimeout(4500);
}
const pos = await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__.buddyPos);
console.log('roamed to:', JSON.stringify(pos));
await page.screenshot({ path: 'shots/r-far.png' });

// battle out here with the big spell move
await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__.walkToNearestWild());
await page.waitForFunction(() => window.__THREE_GAME_DIAGNOSTICS__?.battleActive, null, { timeout: 60000 });
await page.waitForFunction(() => window.__THREE_GAME_DIAGNOSTICS__?.battlePhase === 'choose', null, { timeout: 20000 });
await page.locator('[data-move="2"]').click();
await page.waitForTimeout(500);
const ans = await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__.battleAnswer);
for (const ch of String(ans)) { await page.locator(`.m-key-num >> text="${ch}"`).first().click(); await page.waitForTimeout(90); }
await page.locator('.m-key-go').click();
await page.waitForTimeout(780); // mid spell flight / detonation
await page.screenshot({ path: 'shots/r-spell.png' });
await page.waitForTimeout(260);
await page.screenshot({ path: 'shots/r-boom.png' });
console.log('phase:', await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__.battlePhase));
await browser.close();
server.kill();
