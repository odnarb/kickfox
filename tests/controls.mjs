// Standalone interaction checks for the local music player. No network or account needed.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({
    viewport: { width: 320, height: 620 },
    hasTouch: true,
    offline: true,
  });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(new URL('../dist/Kickfox.html', import.meta.url).href);

  const button = (name) => page.getByRole('button', { name, exact: true }).first();
  const click = (name) => button(name).click();
  const shown = (name) => button(name).waitFor();
  const gone = (name) => button(name).waitFor({ state: 'hidden' });
  const text = (value) => page.getByText(value, { exact: true }).first().waitFor();
  const name = page.getByPlaceholder('Playlist name');
  const songs = async (titles) => {
    // Read only the song rows, excluding the mini player and its transport buttons.
    const expected = titles.map((title) => 'Options for ' + title);
    await page.waitForFunction((labels) => {
      const rows = Array.from(document.querySelectorAll('[aria-label^="Options for "]'));
      return (
        rows.length === labels.length &&
        rows.every((row, i) => row.getAttribute('aria-label') === labels[i])
      );
    }, expected);
  };
  const progress = () =>
    page.waitForFunction(() =>
      /^0:0[1-9]/.test(document.querySelector('[data-testid="seek"]')?.innerText),
    );

  await click('Open library');
  await click('New playlist');
  await click('Save playlist');
  await text('Enter a playlist name.');
  await name.fill('X'.repeat(51));
  await text('Use 50 characters or fewer.');
  await name.fill('Late drive');
  for (const track of ['Canopy', 'Sunspot', 'Slipstream']) await click('Add ' + track + ' to playlist');
  await click('Move Sunspot up');
  await click('Save playlist');
  const order = ['Sunspot', 'Canopy', 'Slipstream'];
  await songs(order);
  await click('Edit playlist');
  assert.equal(await name.inputValue(), 'Late drive');
  await name.fill('Blue hour');
  await click('Remove Canopy from playlist');
  await click('Add Canopy to playlist');
  await click('Move Slipstream down');
  await click('Save playlist');
  await songs(order);
  await click('Back to library');
  await shown('Playlist Blue hour');
  assert.equal(await button('Playlist Late drive').count(), 0);
  await click('New playlist');
  await name.fill('   BLUE   HOUR   ');
  await text('That name is already in use.');
  await click('Close options');
  console.log('Playlist validation, creation, editing, order and rename passed');

  await page.setViewportSize({ width: 390, height: 844 });
  await click('Playlist Blue hour');
  await click('Play playlist');
  await progress();
  await click('View artwork');
  await shown('Close artwork');
  await gone('Open queue');
  await shown('Pause');
  await click('Close artwork');
  await shown('Pause');
  await click('Open queue');
  await songs(order);
  await shown('Pause Sunspot');
  await click('Options for Slipstream');
  await click('Move up');
  await songs(['Sunspot', 'Slipstream', 'Canopy']);
  await click('Options for Canopy');
  await click('Remove from queue');
  await songs(['Sunspot', 'Slipstream']);
  await shown('Pause Sunspot');
  await click('Next song');
  await shown('Pause Slipstream');
  await click('Return to Now playing');
  await progress();
  console.log('Artwork and queue edits preserved playback');

  await click('Repeat off');
  await click('Repeat all');
  await shown('Repeat one');
  await click('More options');
  await click('Sleep timer');
  await click('End of song');
  await shown('Active sleep timer');
  const seek = page.getByTestId('seek');
  const box = await seek.boundingBox();
  assert.ok(box);
  await page.mouse.click(box.x + box.width * 0.985, box.y + 20);
  await gone('Active sleep timer');
  await shown('Play');
  await shown('Repeat one');
  await text('Slipstream');
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="seek"]')?.innerText.startsWith('0:00'),
  );
  console.log('End of song timer overrode repeat one and stopped on the same song');

  await page.reload();
  await click('Open library');
  await click('Recently played');
  await songs(['Slipstream', 'Sunspot']);
  await click('Clear history');
  await click('Confirm clear history');
  await songs([]);
  await gone('Clear history');
  await page.reload();
  await click('Open library');
  await click('Recently played');
  await text('Your last 40 local songs will appear here.');
  await click('Back to library');
  await click('Playlist Blue hour');
  await songs(order);
  await click('Back to library');
  await click('Play Fox Mix');
  await shown('Pause');
  await shown('Repeat off');
  await click('Open queue');
  await page.waitForFunction(
    () => document.querySelectorAll('[aria-label^="Options for "]').length === 4,
  );
  await click('Pause');
  assert.deepEqual(errors, []);
  console.log('History persisted and cleared independently of the saved playlist');
} finally {
  await browser.close();
}
