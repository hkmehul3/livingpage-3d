import { File, Paths } from 'expo-file-system';
import { ScannedPage3D } from '../types';

const INDEX_FILE_NAME = 'livingpage_library_v1.json';
const MAX_SAVED = 24;

function getIndexFile() {
  return new File(Paths.document, INDEX_FILE_NAME);
}

export async function loadSavedLibrary(): Promise<ScannedPage3D[]> {
  try {
    const f = getIndexFile();
    if (!f.exists) return [];
    const raw = await f.text();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function persistLibrary(items: ScannedPage3D[]): Promise<void> {
  try {
    const f = getIndexFile();
    f.write(JSON.stringify(items.slice(0, MAX_SAVED)));
  } catch {
    // ignore storage errors
  }
}

/**
 * Copies the captured camera photo into permanent document storage and saves
 * the scanned 3D page into My Living Library for zero-quota offline replay.
 */
export async function savePageToLibrary(page: ScannedPage3D): Promise<ScannedPage3D> {
  let persistentPhotoUri = page.photoUri;
  try {
    if (page.photoUri && !page.photoUri.includes('lp_photo_')) {
      const src = new File(page.photoUri);
      const base64 = await src.base64();
      const dest = new File(Paths.document, `lp_photo_${page.id}.jpg`);
      dest.write(base64, { encoding: 'base64' });
      persistentPhotoUri = dest.uri;
    }
  } catch {
    // keep original uri if copy fails
  }

  const savedPage: ScannedPage3D = { ...page, photoUri: persistentPhotoUri };
  const existing = await loadSavedLibrary();
  const filtered = existing.filter((p) => p.id !== savedPage.id);
  const next = [savedPage, ...filtered].slice(0, MAX_SAVED);
  await persistLibrary(next);
  return savedPage;
}

export async function attachVideoToSavedPage(pageId: string, videoUri: string): Promise<void> {
  const existing = await loadSavedLibrary();
  const next = existing.map((p) => (p.id === pageId ? { ...p, videoUri } : p));
  await persistLibrary(next);
}

export async function deleteSavedPage(pageId: string): Promise<ScannedPage3D[]> {
  const existing = await loadSavedLibrary();
  const next = existing.filter((p) => p.id !== pageId);
  await persistLibrary(next);
  return next;
}
