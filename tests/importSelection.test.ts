import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newAudio } from '../src/importSelection.ts';

function source(name: string, size: number, lastByte = 0) {
  return {
    name,
    size,
    async read(offset: number, count: number) {
      assert.ok(count > 0 && count <= 256 * 1024 && offset + count <= size);
      const bytes = new Uint8Array(count);
      if (offset + count === size) bytes[count - 1] = lastByte;
      return bytes;
    },
  };
}

test('skips exact duplicates across imports and within a selection, retaining order and alternate versions', async () => {
  const size = 800001;
  const original = source('song.mp3', size);
  const alternate = source('song.mp3', size, 3);
  const other = source('other.mp3', size + 1);
  const result = await newAudio(
    [original],
    [source('renamed.mp3', size), alternate, other, source('again.mp3', size, 3)],
  );
  assert.deepEqual(result, [alternate, other]);
  assert.deepEqual(await newAudio([original], [original]), []);
  assert.deepEqual(await newAudio([], [original]), [original]);
});

test('does not read unmatched sizes, including large files', async () => {
  const huge = {
    size: 2 ** 32 + 1,
    async read(): Promise<Uint8Array> {
      throw Error('Unexpected read');
    },
  };
  assert.deepEqual(await newAudio([source('small', 1)], [huge]), [huge]);
});

test('empty files and incomplete reads cannot silently count as duplicates', async () => {
  await assert.rejects(newAudio([], [source('empty', 0)]), /empty/);
  const partial = { size: 3, read: async () => new Uint8Array(2) };
  await assert.rejects(newAudio([partial], [partial]), /entire audio/);
});
