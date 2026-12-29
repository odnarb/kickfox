type Credit = { id: string; title: string; artist: string };

const normalize = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

function uniqueCredits(rows: Credit[]) {
  const index = new Map<string, string | null>();
  for (const row of rows) {
    const title = normalize(row.title);
    const artist = normalize(row.artist);
    if (!title || !artist) continue;
    const key = JSON.stringify([title, artist]);
    // Keep an ambiguous entry ambiguous even if a third recording has these credits.
    index.set(key, index.has(key) ? null : row.id);
  }
  return index;
}

/** Map catalog IDs to unique local imports in playlist order. Never guess among recordings. */
export function matchCatalog(catalog: Credit[], tracks: Credit[]) {
  const imports = uniqueCredits(tracks.filter((t) => t.id.startsWith('local-')));
  const matched = new Map<string, string>();
  if (!imports.size) return matched;
  for (const [key, catalogId] of uniqueCredits(catalog)) {
    const localId = imports.get(key);
    if (catalogId && localId) matched.set(catalogId, localId);
  }
  return matched;
}
