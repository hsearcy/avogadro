import { chromium } from '@playwright/test';
import { spawn } from 'child_process';
const server = spawn('npx', ['vite', '--port', '5189', '--strictPort'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', e => console.log('PAGEERROR:', e.message));
page.on('console', m => { if (m.type() === 'error' && !/fetch|CONNECTION/i.test(m.text())) console.log('CONSOLE:', m.text().slice(0,200)); });
await page.goto('http://127.0.0.1:5189/?profile=world' + Date.now());
await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 25);
await page.waitForTimeout(1500);
await page.screenshot({ path: 'shots/w-start.png' });
// zoom out for an overview: scroll wheel out
await page.mouse.move(640, 380);
for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 240); await page.waitForTimeout(90); }
await page.waitForTimeout(900);
await page.screenshot({ path: 'shots/w-overview.png' });
const d = await page.evaluate(() => ({ calls: window.__THREE_GAME_DIAGNOSTICS__.renderer.calls, tris: window.__THREE_GAME_DIAGNOSTICS__.renderer.triangles }));
console.log('render:', JSON.stringify(d));
await browser.close();
server.kill();
