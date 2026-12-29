import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeFile, mp3Credits } from '../src/filenames.ts';

test('filename credits override embedded fields and keep punctuation', () => {
  for (const sep of ['-', '–', '—']) {
    assert.deepEqual(
      describeFile('  Listener  ' + sep + '  Mix.02 - Alt.MP3', { title: 'Other', artist: 'Original' }),
      {
        title: 'Mix.02 - Alt',
        artist: 'Listener',
        ext: 'mp3',
      },
    );
  }
  assert.equal(describeFile('04.mp3', { title: 'Sky' }).artist, 'Unknown artist');
  assert.equal(describeFile('song.FLAC').title, 'song');
  assert.equal(describeFile('.wav').title, 'Untitled');
  for (const invalid of ['no-extension', 'x.mp3.exe', 'mp3', 'x.m3u'])
    assert.throws(() => describeFile(invalid));
});

function size(length: number, version: number) {
  const octets = [0, 0, 0, 0];
  const base = version === 4 ? 128 : 256;
  for (let i = 3; i >= 0; i--) {
    octets[i] = length % base;
    length = Math.floor(length / base);
  }
  return octets;
}
function frame(version: number, id: string, content: number[]) {
  return [...Buffer.from(id), ...size(content.length, version), 0, 0, ...content];
}
function file(version: number, body: number[]) {
  return new Uint8Array([...Buffer.from('ID3'), version, 0, 0, ...size(body.length, 4), ...body]);
}

test('reads bounded text fields from MP3 ID3v2.3 and 2.4 tags in multiple encodings', () => {
  for (const v of [3, 4]) {
    const tag = file(v, [
      ...frame(v, 'APIC', Array(270).fill(0)),
      ...frame(v, 'TIT2', [3, ...Buffer.from('Mañana 🌦'), 0]),
      ...frame(v, 'TPE1', [1, 255, 254, ...Buffer.from('週末', 'utf16le')]),
    ]);
    assert.deepEqual(mp3Credits(tag), { title: 'Mañana 🌦', artist: '週末' });
    assert.deepEqual(describeFile('0001.mp3', mp3Credits(tag)), {
      title: 'Mañana 🌦',
      artist: '週末',
      ext: 'mp3',
    });
  }
  const tag = file(4, [
    ...frame(4, 'TIT2', [0, 65, 233, 0, 98]),
    ...frame(4, 'TPE1', [2, 0, 66, 0, 67]),
  ]);
  assert.deepEqual(mp3Credits(tag), { title: 'Aé', artist: 'BC' });
});

test('truncated, oversized, unknown and malformed frames fall back safely', () => {
  const good = file(4, frame(4, 'TIT2', [3, 65, 66, 67]));
  for (let i = 0; i < good.length; i++) assert.deepEqual(mp3Credits(good.slice(0, i)), {});
  const nonsense = [
    new Uint8Array([6, 3, 4]),
    file(2, frame(4, 'TIT2', [3, 65])),
    file(4, frame(4, 'TIT2', [9, 65])),
    file(3, frame(3, 'TIT2', [1, 66, 67])),
    file(4, frame(4, 'TIT2', Array(2200).fill(1))),
    file(4, [...Buffer.from('TIT2'), 255, 255, 255, 255, 0, 0, 3, 65]),
    file(3, [...Buffer.from('TIT2'), 255, 255, 255, 255, 0, 0, 3, 65]),
  ];
  for (const data of nonsense) assert.deepEqual(mp3Credits(data), {});
});
