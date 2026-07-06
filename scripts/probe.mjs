import { chromium } from '@playwright/test';
import { spawn } from 'child_process';
const server = spawn('npx', ['vite', '--port', '5189', '--strictPort'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
page.on('pageerror', e => console.log('PAGEERROR:', e.message));
page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE error:', m.text().slice(0, 400)); });
await page.goto('http://127.0.0.1:5189/');
await page.waitForTimeout(2500);
await page.screenshot({ path: 'shots/crowd.png' });
// hopper solo
await page.click('#clear-all');
await page.click('[data-plan="hopper"]');
for (let i = 0; i < 4; i++) { await page.waitForTimeout(700); await page.screenshot({ path: `shots/hopper${i}.png` }); }
// flyer solo
await page.click('#clear-all');
await page.click('[data-plan="flyer"]');
await page.waitForTimeout(1800);
await page.screenshot({ path: 'shots/flyer.png' });
// quad + bug
await page.click('#clear-all');
await page.click('[data-plan="quad"]');
await page.click('[data-plan="bug"]');
await page.waitForTimeout(2200);
await page.screenshot({ path: 'shots/quadbug.png' });
await browser.close();
server.kill();
