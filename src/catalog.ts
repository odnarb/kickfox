export type LinkItem = {
  id: string;
  kind: 'track' | 'episode';
  title: string;
  artist: string;
  duration: string;
};
export type Catalog = { name: string; playlistId?: string; items: LinkItem[] };
export const CATALOG_BYTES = 1024 * 1024;

const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9]{22}$/.test(id);
const validKind = (kind: unknown): kind is LinkItem['kind'] => kind === 'track' || kind === 'episode';

export function linkFor(catalog: Catalog, item?: LinkItem): string | null {
  const base = 'https://open.spotify.com/';
  if (item) return validKind(item.kind) && validId(item.id) ? base + item.kind + '/' + item.id : null;
  return validId(catalog.playlistId) ? base + 'playlist/' + catalog.playlistId : null;
}

function validLabel(value: unknown, limit: number): value is string {
  return (
    typeof value === 'string' &&
    value.length <= limit &&
    value.trim().length > 0 &&
    !/[\u0000-\u001f\u007f]|:\/\/|\b(?:https?|file|blob|content|data|javascript):/i.test(value)
  );
}

function onlyFields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => keys.includes(key))
  );
}

export function parseCatalog(json: string): Catalog {
  if (json.length > CATALOG_BYTES || new TextEncoder().encode(json).length > CATALOG_BYTES)
    throw new Error('Playlist files can be up to 1 MB.');
  let data: unknown;
  try {
    data = JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Choose a valid playlist JSON file.');
  }
  if (Array.isArray(data)) data = { name: 'Imported playlist', items: data };
  if (!onlyFields(data, ['name', 'playlistId', 'items']) || !validLabel(data.name, 100))
    throw new Error('Choose a playlist with a name and an items list.');
  const { name, playlistId, items } = data;
  if (playlistId !== undefined && !validId(playlistId))
    throw new Error('Use a 22-character Spotify playlist ID or omit playlistId.');
  if (!Array.isArray(items) || !items.length || items.length > 5000)
    throw new Error('Choose a playlist with 1 to 5,000 items.');
  const ids = new Set<string>();
  const rows = items.map((row: unknown, index): LinkItem => {
    if (
      !onlyFields(row, ['id', 'kind', 'title', 'artist', 'duration']) ||
      !validId(row.id) ||
      !validKind(row.kind) ||
      !validLabel(row.title, 300) ||
      !validLabel(row.artist, 300) ||
      typeof row.duration !== 'string' ||
      !/^\d{1,4}:[0-5]\d$/.test(row.duration)
    )
      throw new Error(`Check the Spotify metadata for item ${index + 1}.`);
    const { id, kind, title, artist, duration } = row;
    if (ids.has(id)) throw new Error(`Item ${index + 1} repeats a Spotify ID.`);
    ids.add(id);
    return { id, kind, title: title.trim(), artist: artist.trim(), duration };
  });
  return { name: name.trim(), ...(playlistId && { playlistId }), items: rows };
}
