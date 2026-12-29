// Run against the standalone export. Only a bundled original supplies audio.
// The fixture's temporary display credits exercise playlist matching offline.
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
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) errors.push('Unexpected network request ' + request.url());
  });
  page.on('console', (m) => {
    if (m.text() === 'Unexpected external navigation') errors.push(m.text());
  });
  await page.addInitScript(() => {
    window.open = () => {
      console.error('Unexpected external navigation');
      return null;
    };
  });
  await page.goto(new URL('../dist/Kickfox.html', import.meta.url).href);
  const button = (name) => page.getByRole('button', { name, exact: true }).first();
  const click = (name) => button(name).click();
  const wait = (name) => button(name).waitFor();
  const choose = async (label, file) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click(label)]);
    await chooser.setFiles(file);
  };

  const fixture = catalog.items[0];
  await click('Open library');
  await choose('Add audio files', {
    name: fixture.artist + ' - ' + fixture.title + '.mp3',
    mimeType: 'audio/mpeg',
    buffer: readFileSync(new URL('../assets/sunspot.mp3', import.meta.url)),
  });
  await wait('Play ' + fixture.title);
  await page.reload();
  await click('Open library');
  await wait('Play ' + fixture.title);
  await choose('Add audio files', {
    name: 'Renamed.mp3',
    mimeType: 'audio/mpeg',
    buffer: readFileSync(new URL('../assets/sunspot.mp3', import.meta.url)),
  });
  await page.getByText('Already in your library').waitFor();
  assert.equal(await button('Play Renamed').count(), 0);
  await click('Settings');
  await choose('Import playlist links', {
    name: 'links.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalog)),
  });
  const credit = fixture.title + ' by ' + fixture.artist;
  await wait('Open playlist in Spotify');
  await wait('Open ' + credit + ' in Spotify');
  await wait('Play ' + credit + ' locally');
  await click('Play local matches');
  await wait('Pause');
  await page.getByText(fixture.title, { exact: true }).first().waitFor();
  await page.waitForFunction(() =>
    /^0:0[1-9]/.test(document.querySelector('[data-testid="seek"]')?.innerText),
  );
  await click('Pause');
  console.log('Imported audio survived reload and played locally from the Spotify list');

  const title = 'Night Ride';
  const artist = 'Test Listener';
  const field = (name) => page.getByRole('textbox', { name, exact: true });
  await click('More options');
  await click('Edit song');
  await field('Song title').fill(title);
  await field('Artist').fill(artist);
  const art = button('Waterfall artwork');
  const thumbnail = await art.boundingBox();
  assert.ok(
    thumbnail && thumbnail.height > 40 && thumbnail.height < 220,
    'Artwork thumbnails should fit the editor',
  );
  await art.click();
  await click('Save song');
  await page.getByText(title, { exact: true }).first().waitFor();
  await page.reload();
  await page.getByText(title, { exact: true }).first().waitFor();
  await page.getByText(artist, { exact: true }).first().waitFor();
  // Compare the restored full-screen scene to the chosen thumbnail in the same page load.
  const scene = await page
    .locator('img')
    .evaluateAll(
      (images) =>
        images.find((img) => img.parentElement.getBoundingClientRect().width >= window.innerWidth - 1)
          ?.src,
    );
  assert.ok(scene, 'Missing artwork behind the player');
  await click('More options');
  await click('Edit song');
  assert.equal(await field('Song title').inputValue(), title);
  assert.equal(await field('Artist').inputValue(), artist);
  assert.equal(await art.locator('img').getAttribute('src'), scene);
  await click('Close options');
  await click('Like song');
  await click('Open library');
  await click('Roadside Radio, Spotify playlist');
  await wait('Open ' + credit + ' in Spotify');
  assert.equal(await button('Play local matches').count(), 0);
  await click('Back to library');
  console.log('Credits and artwork persisted, and the stale playlist match disappeared');

  const mix = 'Offline favorites';
  await click('New playlist');
  await field('Playlist name').fill(mix);
  await click('Add ' + title + ' to playlist');
  await click('Save playlist');
  await wait('Edit playlist');
  await click('Back to library');
  await click('Settings');
  await click('Remove playlist links');
  await click('Confirm remove links');
  await wait('Import playlist links');
  const [download] = await Promise.all([page.waitForEvent('download'), click('Export backup')]);
  const buffer = readFileSync(await download.path());
  const backup = JSON.parse(buffer.toString('utf8'));
  assert.equal(backup.tracks.length, 1);
  const id = backup.tracks[0].id;
  assert.deepEqual(backup.tracks, [{ id, title, artist }]);
  assert.deepEqual(backup.favorites, [id]);
  assert.deepEqual(backup.playlists, [{ name: mix, ids: [id] }]);
  assert.doesNotMatch(buffer.toString('utf8'), /file:|blob:|data:audio|https?:/);

  await click('Back to library');
  await click('Playlist ' + mix);
  await click('Delete playlist');
  await click('Confirm removal');
  await wait('Settings');
  assert.equal(await button('Playlist ' + mix).count(), 0);
  await click('Return to Now playing');
  await click('Unlike song');
  await wait('Like song');
  await click('Open library');
  await click('Settings');
  await choose('Restore backup', {
    name: download.suggestedFilename(),
    mimeType: 'application/json',
    buffer,
  });
  await page
    .getByText(/Added 1 playlist|Restored 1 playlist/)
    .first()
    .waitFor();
  await page.reload();
  await wait('Unlike song');
  await click('Open library');
  await click('Playlist ' + mix);
  await wait('Play ' + title);
  await click('Back to library');
  await click('Liked songs');
  await wait('Play ' + title);
  assert.deepEqual(errors, []);
  console.log(
    'Restored the playlist and favorite from a metadata-only backup and verified after reload',
  );
} finally {
  await browser.close();
}
