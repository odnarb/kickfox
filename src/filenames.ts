export const supported = /^(mp3|m4a|wav|aac|flac)$/;
type Credits = { title: string; artist: string };

// Read only simple, uncompressed title and artist frames. The caller supplies
// a bounded prefix. An unreadable or incomplete tag never prevents an import.
function syncInt(data: Uint8Array, index: number) {
  let value = 0;
  for (let i = index; i < index + 4; i++) {
    if (data[i] > 127) return -1;
    value = value * 128 + data[i];
  }
  return value;
}

function textFrame(bytes: Uint8Array): string {
  if (bytes.length < 2 || bytes.length > 2048) return '';
  const encoding = bytes[0];
  let output = '';
  if (encoding === 0) {
    output = String.fromCharCode(...bytes.subarray(1));
  } else if (encoding === 3) {
    try {
      output = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(1));
    } catch {
      return '';
    }
  } else if (encoding === 1 || encoding === 2) {
    const little = encoding === 1 && bytes[1] === 255 && bytes[2] === 254;
    if (encoding === 1 && !little && !(bytes[1] === 254 && bytes[2] === 255)) return '';
    for (let i = encoding === 1 ? 3 : 1; i + 1 < bytes.length; i += 2) {
      const code = little ? bytes[i] + bytes[i + 1] * 256 : bytes[i] * 256 + bytes[i + 1];
      if (!code) break;
      output += String.fromCharCode(code);
    }
  }
  return output
    .split('\0')[0]
    .replace(/[\u0001-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, 180);
}

export function mp3Credits(bytes: Uint8Array): Partial<Credits> {
  const tags: Partial<Credits> = {};
  if (bytes.length < 10 || String.fromCharCode(...bytes.subarray(0, 3)) !== 'ID3') return tags;
  const version = bytes[3];
  if ((version !== 3 && version !== 4) || bytes[5] & 0xc0) return tags;
  const end = Math.min(bytes.length, 10 + syncInt(bytes, 6));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let offset = 10; offset + 10 <= end && (!tags.title || !tags.artist); ) {
    const frame = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = version === 4 ? syncInt(bytes, offset + 4) : view.getUint32(offset + 4);
    if (!/^[A-Z0-9]{4}$/.test(frame) || size <= 0 || offset + 10 + size > end) break;
    if (!bytes[offset + 9] && (frame === 'TIT2' || frame === 'TPE1')) {
      const value = textFrame(bytes.subarray(offset + 10, offset + 10 + size));
      if (value) tags[frame === 'TIT2' ? 'title' : 'artist'] = value;
    }
    offset += 10 + size;
  }
  return tags;
}

export function describeFile(name: string, tags?: Partial<Credits>) {
  const dot = name.lastIndexOf('.');
  const ext = name.slice(dot + 1).toLowerCase();
  if (dot < 0 || !supported.test(ext)) throw new Error('Choose MP3, M4A, WAV, AAC or FLAC files.');
  const stem = name.slice(0, dot).trim();
  const parts = stem.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return {
    title: parts?.[2]?.trim() || tags?.title || stem || 'Untitled',
    artist: parts?.[1]?.trim() || tags?.artist || 'Unknown artist',
    ext,
  };
}
