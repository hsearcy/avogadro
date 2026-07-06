import { expect, test } from '@playwright/test';

const diag = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const d = window.__THREE_GAME_DIAGNOSTICS__!;
    return {
      frame: d.frame,
      battle: d.battleActive ?? false,
      phase: d.battlePhase ?? null,
      answer: d.battleAnswer ?? null,
      collection: d.collectionCount ?? 0,
    };
  });

test('mathlings: full battle is winnable through the gem pad', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  // Scratch profile: never touch the kid's save.
  await page.goto(`/?profile=e2e${Date.now()}`);
  await expect(page.locator('#game-canvas')).toBeVisible();
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 15);

  // First launch grants the starter buddy.
  let d = await diag(page);
  expect(d.collection).toBeGreaterThanOrEqual(1);
  const startCollection = d.collection;

  // Walk into an encounter.
  await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__!.walkToNearestWild!());
  await page.waitForFunction(() => window.__THREE_GAME_DIAGNOSTICS__!.battleActive === true, null, {
    timeout: 45_000,
  });

  // Play to victory: always pick the big move and answer correctly.
  const t0 = Date.now();
  while (Date.now() - t0 < 120_000) {
    d = await diag(page);
    if (!d.battle) break;
    if (d.phase === 'choose') {
      const btn = page.locator('[data-move="2"]');
      if (await btn.isVisible()) await btn.click();
      else await page.waitForTimeout(200);
    } else if ((d.phase === 'solve' || d.phase === 'defend') && d.answer !== null) {
      await page.waitForTimeout(250);
      for (const ch of String(d.answer)) {
        await page.locator(`.m-key-num >> text="${ch}"`).first().click();
        await page.waitForTimeout(80);
      }
      await page.locator('.m-key-go').click();
      await page.waitForTimeout(400);
    } else {
      await page.waitForTimeout(250);
    }
  }

  // Victory adds the wild to the collection (persisted locally even offline).
  await expect
    .poll(() => page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__!.collectionCount ?? 0), {
      timeout: 10_000,
    })
    .toBeGreaterThan(startCollection);

  // Collection panel opens and shows the new friend.
  await page.locator('.m-pack').click();
  await expect(page.locator('.m-creature').first()).toBeVisible();

  const screenshot = await page.screenshot({ fullPage: true });
  await testInfo.attach(`${testInfo.project.name}-mathlings`, {
    body: screenshot,
    contentType: 'image/png',
  });

  expect(pageErrors).toEqual([]);
  expect(consoleErrors.filter((e) => !e.includes('Failed to fetch') && !e.includes('ERR_CONNECTION'))).toEqual([]);
});
