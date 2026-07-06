import { chromium } from '@playwright/test';
import { spawn } from 'child_process';
const server = spawn('npx', ['vite', '--port', '5189', '--strictPort'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
page.on('pageerror', e => console.log('PAGEERROR:', e.message));
page.on('console', m => { if (m.type() === 'error' && !/fetch|CONNECTION/i.test(m.text())) console.log('CONSOLE:', m.text().slice(0,200)); });
await page.goto('http://127.0.0.1:5189/?profile=teach' + Date.now());
await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 15);
await page.screenshot({ path: 'shots/t-meadow.png' });
await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__.walkToNearestWild());
await page.waitForFunction(() => window.__THREE_GAME_DIAGNOSTICS__?.battleActive, null, { timeout: 60000 });
await page.waitForFunction(() => window.__THREE_GAME_DIAGNOSTICS__?.battlePhase === 'choose', null, { timeout: 20000 });
await page.locator('[data-move="1"]').click();
await page.waitForTimeout(600);

const typeAnswer = async (val) => {
  for (const ch of String(val)) { await page.locator(`.m-key-num >> text="${ch}"`).first().click(); await page.waitForTimeout(100); }
  await page.locator('.m-key-go').click();
  await page.waitForTimeout(500);
};
const ans = await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__.battleAnswer);
console.log('real answer:', ans);
// wrong #1 → strategy hint
await typeAnswer(ans === 39 ? 38 : ans + 1);
const hint1 = await page.locator('[data-el="hintLine"]').textContent();
console.log('after miss 1 hint:', JSON.stringify(hint1));
await page.screenshot({ path: 'shots/t-hint.png' });
// wrong #2 → reveal + must type
await typeAnswer(ans === 39 ? 38 : ans + 1);
const hint2 = await page.locator('[data-el="hintLine"]').textContent();
console.log('after miss 2 reveal:', JSON.stringify(hint2));
await page.screenshot({ path: 'shots/t-reveal.png' });
// wrong again in reveal mode → no progress, still asks
await typeAnswer(ans === 39 ? 38 : ans + 1);
console.log('phase after wrong in reveal:', await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__.battlePhase));
// finally type the right one → attack
await typeAnswer(ans);
await page.waitForTimeout(900);
console.log('phase after typing it:', await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__.battlePhase));
await page.screenshot({ path: 'shots/t-attack.png' });
await browser.close();
server.kill();
