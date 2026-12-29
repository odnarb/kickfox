import { readSelection } from './jsonFiles';
import { File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { Platform } from 'react-native';
import { BACKUP_BYTES, encodeLibrary, mergeLibrary } from './backup';

type Library = Parameters<typeof encodeLibrary>;
const web = Platform.OS === 'web';

export async function exportLibrary(...library: Library): Promise<void> {
  const json = encodeLibrary(...library);
  const name = 'kickfox-library-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  try {
    if (web) {
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
      return;
    }
    if (!(await isAvailableAsync())) throw new Error();
    // Sharing can return before the destination has read the file, so retain it in cache.
    const backup = new File(Paths.cache, name);
    backup.create();
    await backup.write(json);
    await shareAsync(backup.uri, {
      dialogTitle: 'Save library backup',
      ...(Platform.OS === 'ios' ? { UTI: 'public.json' } : { mimeType: 'application/json' }),
    });
  } catch {
    throw new Error('Couldn’t export the backup on this device.');
  }
}

export async function importLibrary(...library: Library) {
  const json = await readSelection(BACKUP_BYTES).catch(() => {
    throw new Error('Choose a readable JSON backup up to 2 MB.');
  });
  return json === null ? null : mergeLibrary(json, ...library);
}
