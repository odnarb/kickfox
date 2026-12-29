import { getDocumentAsync } from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { CATALOG_BYTES, parseCatalog, type Catalog } from './catalog';

export async function readSelection(maxBytes: number) {
  const web = Platform.OS === 'web';
  const result = await getDocumentAsync({
    type: web ? ['.json', 'application/json'] : ['application/json', 'text/plain'],
    multiple: false,
    copyToCacheDirectory: true,
    base64: false,
  });
  if (result.canceled || !result.assets.length) return null;
  const asset = result.assets[0];
  const copy = web ? null : new File(asset.uri);
  try {
    const file = copy ?? asset.file;
    if (!file || !file.size || file.size > maxBytes) throw new Error();
    return await file.text();
  } finally {
    if (web) URL.revokeObjectURL(asset.uri);
    else if (copy) {
      try {
        const cache = new Directory(Paths.cache, 'DocumentPicker');
        if (copy.parentDirectory.uri === cache.uri && copy.exists) copy.delete();
      } catch {
        // The OS can reclaim any leftover picker cache.
      }
    }
  }
}

export async function pickCatalog(): Promise<Catalog | null> {
  const json = await readSelection(CATALOG_BYTES).catch(() => {
    throw new Error('Choose a readable playlist JSON file up to 1 MB.');
  });
  return json === null ? null : parseCatalog(json);
}
