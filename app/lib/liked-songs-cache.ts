import type { SavedTrack } from '@spotify/web-api-ts-sdk';
import type { LikedTrack } from './liked-library';

// The liked songs and the library last built from them, kept on the reader's own device so the
// next visit opens with them.

const DB_VERSION = 3;
const STORE = 'kept';

interface Kept {
  liked: LikedTrack[];
  /** /api/library's answer. */
  library: { shape: number; text: string };
}

// Raise this when what /api/library answers changes shape: a kept copy of the old one is ignored.
const LIBRARY_SHAPE = 1;

function openDB(userId: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(`SpotifyCache:${userId}`, DB_VERSION);
    request.onerror = () => reject(request.error);
    // Another tab still holds the old version open.
    request.onblocked = () => reject(new Error('the kept library is in use by another tab'));
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = () => {
      const db = request.result;
      const store = db.createObjectStore(STORE);
      // Version 2 kept Spotify's whole track objects, in no order. Carry the likes over, so an
      // upgrade needs nothing from Spotify.
      if (!db.objectStoreNames.contains('likedSongs')) return;
      const old = request.transaction!.objectStore('likedSongs').getAll();
      old.onsuccess = () => {
        const liked = (old.result as SavedTrack[])
          .map(({ track, added_at }) => ({ id: track.id, addedAt: added_at }))
          .sort((left, right) => right.addedAt.localeCompare(left.addedAt));
        store.put(liked, 'liked');
        db.deleteObjectStore('likedSongs');
        db.deleteObjectStore('metadata');
      };
    };
  });
}

async function withStore<T>(
  userId: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDB(userId);
  try {
    return await new Promise((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

// Losing the kept copy only costs time, so a failure is logged and the network answers instead.
async function read<K extends keyof Kept>(userId: string, key: K): Promise<Kept[K] | null> {
  try {
    return (await withStore(userId, 'readonly', (store) => store.get(key))) ?? null;
  } catch (error) {
    console.error(`Failed to read the kept ${key}:`, error);
    return null;
  }
}

async function keep<K extends keyof Kept>(userId: string, key: K, value: Kept[K]): Promise<void> {
  try {
    await withStore(userId, 'readwrite', (store) => store.put(value, key));
  } catch (error) {
    console.error(`Failed to keep the ${key}:`, error);
  }
}

export const readKeptLikedSongs = (userId: string) => read(userId, 'liked');
export const keepLikedSongs = (userId: string, tracks: LikedTrack[]) =>
  keep(userId, 'liked', tracks);

export async function readKeptLibrary(userId: string): Promise<string | null> {
  const kept = await read(userId, 'library');
  return kept?.shape === LIBRARY_SHAPE ? kept.text : null;
}
export const keepLibrary = (userId: string, text: string) =>
  keep(userId, 'library', { shape: LIBRARY_SHAPE, text });
