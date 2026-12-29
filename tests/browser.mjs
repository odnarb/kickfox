// Run against the portable export with network access disabled.
// Spotify navigation is captured locally so the test never requests a stream.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import catalog from './links.json' with { type: 'json' };

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    offline: true,
  });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.open = (url) => {
      window.clickedUrl = url;
      return null;
    };
  });
  await page.goto(new URL('../dist/Kickfox.html', import.meta.url).href);
  const button = (name) => page.getByRole('button', { name, exact: true }).first();
  const click = (name) => button(name).click();
  const wait = (name) => button(name).waitFor();
  const seek = page.getByTestId('seek');
  const scrub = async (fraction) => {
    const bounds = await seek.boundingBox();
    assert.ok(bounds);
    await page.mouse.click(bounds.x + bounds.width * fraction, bounds.y + 20);
  };
  const advances = () =>
    page.waitForFunction(() =>
      /^0:0[1-9]/.test(document.querySelector('[data-testid="seek"]')?.innerText),
    );
  const elapsed = async () => (await seek.innerText()).split('\n')[0];
  await click('Play');
  await advances();
  await click('Pause');
  await scrub(0.305);
  await page.waitForFunction(() =>
    /^0:3[56]/.test(document.querySelector('[data-testid="seek"]')?.innerText),
  );
  await click('Like song');
  const stamp = await elapsed();
  // A paused seek must survive a second cold start after media metadata has loaded.
  for (let i = 0; i < 3; i++) {
    await page.reload();
    await wait('Unlike song');
    await wait('Play');
    assert.equal(await elapsed(), stamp);
    await page.waitForTimeout(300);
    assert.equal(await elapsed(), stamp);
  }
  console.log('Local position and like restored at', stamp);
  for (const label of ['Shuffle', 'Shuffle', 'Repeat off', 'Repeat all', 'Repeat one'])
    await click(label);
  await click('Play');
  await scrub(0.985);
  await page.getByText('Slipstream', { exact: true }).first().waitFor();
  await wait('Pause');
  await click('Open queue');
  await click('Pause Slipstream');
  await wait('Play Slipstream');
  await click('Save queue as playlist');
  await page.getByPlaceholder('Playlist name').fill('Road trip');
  await click('Save playlist');
  await click('Back to library');
  await click('Playlist Road trip');
  await click('Play playlist');
  await click('Pause');
  await click('Open library');
  console.log('Queue advanced, paused and saved as a playlist');

  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('Add audio files')]);
  await chooser.setFiles({
    name: 'Listener - Morning Mix.mp3',
    mimeType: 'audio/mpeg',
    buffer: readFileSync(new URL('../assets/sunspot.mp3', import.meta.url)),
  });
  await click('Play Morning Mix');
  await wait('Pause');
  await advances();
  await click('More options');
  await click('Remove from Kickfox');
  await click('Confirm removal');
  await click('Open library');
  assert.equal(await button('Play Morning Mix').count(), 0);
  console.log('Imported, played and removed a local copy');

  await click('Settings');
  const [links] = await Promise.all([page.waitForEvent('filechooser'), click('Import playlist links')]);
  await links.setFiles({
    name: 'links.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalog)),
  });
  await wait('Open playlist in Spotify');
  await click('Back to library');
  await page.getByPlaceholder('Find a song or artist').fill('Cloud Station');
  await click('Search Spotify playlist');
  await click('Open Sunday Sky by Cloud Station in Spotify');
  await wait('Reopen Sunday Sky in Spotify');
  await wait('Play');
  assert.equal(
    await page.evaluate(() => window.clickedUrl),
    'https://open.spotify.com/track/' + catalog.items[1].id,
  );
  await page.reload();
  await wait('Reopen Sunday Sky in Spotify');
  await click('Open playlist in Spotify');
  assert.equal(
    await page.evaluate(() => window.clickedUrl),
    'https://open.spotify.com/playlist/' + catalog.playlistId,
  );
  await page.setViewportSize({ width: 700, height: 345 });
  await page.getByPlaceholder('Search this playlist').fill('Test Host');
  await click('Open Radio Notes by Test Host in Spotify');
  assert.equal(
    await page.evaluate(() => window.clickedUrl),
    'https://open.spotify.com/episode/' + catalog.items[2].id,
  );
  await page.setViewportSize({ width: 1150, height: 820 });
  await wait('Open queue');
  await click('Back to library');
  await click('Playlist Road trip');
  await click('Delete playlist');
  await click('Confirm removal');
  await wait('Play Slipstream');
  assert.equal(await button('Playlist Road trip').count(), 0);
  const volume = page.getByRole('slider', { name: 'Playback volume' });
  await click('Mute');
  assert.equal(await volume.inputValue(), '0');
  await click('Unmute');
  await page.keyboard.press('ArrowDown');
  assert.equal(await volume.inputValue(), '95');
  await wait('Play Foxfire');
  await page.keyboard.press('Shift+ArrowRight');
  await wait('Pause Slipstream');
  await page.getByPlaceholder('Find a song or artist').fill('Moon');
  await page.keyboard.press('m');
  assert.equal(await volume.inputValue(), '95');
  await click('Pause');
  await page.reload();
  await wait('Play Slipstream');
  assert.equal(await volume.inputValue(), '95');
  await page.setViewportSize({ width: 720, height: 340 });
  for (const control of ['Play', 'Open queue', 'More options']) {
    const box = await button(control).boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= 340, control);
  }
  assert.deepEqual(errors, []);
  console.log('Spotify destinations, session recovery and desktop layout passed');
} finally {
  await browser.close();
}
