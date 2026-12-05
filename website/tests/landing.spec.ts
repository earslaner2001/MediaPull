import { expect, test } from '@playwright/test';

const api = 'https://api.github.com/repos/earslaner2001/MediaPull';
const exe = 'https://github.com/earslaner2001/MediaPull/releases/download/v2.4.3/MediaPull-Setup.exe';
test.beforeEach(async ({ page }) => {
  await page.route(api, r => r.fulfill({ json: { stargazers_count: 21 } }));
  await page.route(`${api}/releases/latest`, r => r.fulfill({ json: {
    assets: [{ name: 'latest.yml' }, { name: 'MediaPull-Setup.exe', browser_download_url: exe }],
  } }));
});

test('presets, keyboard navigation, clipboard, stars and installer', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', {name:'21 GitHub stars'})).toBeVisible();
  await page.getByRole('tab', {name:'TikTok No-Watermark'}).click();
  await expect(page.getByRole('tabpanel')).toContainText('ByteVC1 HEVC');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tabpanel')).toContainText('prores_ks .mov');
  await page.getByRole('button', {name:'Copy output summary'}).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('alpine-master.mov');
  await page.getByRole('button', {name:'Copy git clone command'}).click();
  await expect(page.getByText('Command copied', {exact:true})).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('git clone https://github.com/earslaner2001/MediaPull.git');
  await page.route(exe, r => r.fulfill({body:'sample', headers:{'content-type':'application/octet-stream','content-disposition':'attachment; filename=MediaPull-Setup.exe'}}));
  const download = page.waitForEvent('download');
  await page.getByRole('link', {name:'Download for Windows (.exe)'}).last().click();
  expect((await download).url()).toBe(exe);
  await expect(page.getByText('Downloading MediaPull v2.4.3 Setup...')).toBeVisible();
});

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({width, height: 900});
    await page.goto('/');
    await expect(page.getByRole('heading', {level:1})).toContainText('Black Screens');
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.locator('#pipeline').scrollIntoViewIfNeeded();
    await expect(page.locator('.mp-flow__canvas > svg path[d]')).not.toHaveCount(0);
    if (width < 860) {
      await page.getByRole('button', {name:'Open navigation'}).click();
      await page.getByRole('link', {name:'Features',exact:true}).click();
      await expect(page).toHaveURL(/#features$/);
    }
  });
}

test('pro purchase section links to Gumroad', async ({ page }) => {
  await page.goto('/pro');
  await expect(page.getByRole('heading', { level: 2, name: 'Start free. Finish with Pro.' })).toBeVisible();
  await expect(page.locator('#pro a.download.price-cta')).toHaveAttribute('href', 'https://earslaner2001.gumroad.com/l/mediapull-pro');
});

test('release failure offers recovery and retains the preview', async ({page}) => {
  await page.route(`${api}/releases/latest`, r => r.fulfill({status:403,body:''}));
  await page.goto('/indir');
  await page.locator('#install .download').click();
  await expect(page.getByRole('button', {name:'Releases ↗'})).toBeVisible();
  await expect(page.getByRole('tab', {selected:true})).toHaveText('YouTube 4K HDR');
});
