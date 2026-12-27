'use client';

import { useEffect, useRef, useState } from 'react';
import type { MaxInt } from '@spotify/web-api-ts-sdk';
import { createSpotifySdk } from '@/lib/spotify-sdk';
import type { LikedTrack } from './liked-library';
import { keepLikedSongs, readKeptLikedSongs } from './liked-songs-cache';
import { withNewLikes } from './liked-songs-merge';

const spotifyClientId = process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID ?? '';

const PAGE = 50 as MaxInt<50>;
/** Pages asked for at once: quick, without running into Spotify's rate limit. */
const PAGES_AT_ONCE = 6;

interface UseLikedSongsResult {
  /** Until `loading` ends, only the newest page. */
  tracks: LikedTrack[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
}

/** `accessToken` is null until Spotify's token arrives; the kept list needn't wait for it. */
export function useLikedSongs(accessToken: string | null, userId: string): UseLikedSongsResult {
  // Undefined while the kept list is being read; null when there is none.
  const [kept, setKept] = useState<LikedTrack[] | null | undefined>(undefined);
  const [tracks, setTracks] = useState<LikedTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const fetched = useRef(false);

  useEffect(() => {
    let cancelled = false;
    readKeptLikedSongs(userId).then((found) => {
      if (cancelled) return;
      // A stale list is still a whole library: show it now and refresh behind it.
      if (found?.length) {
        setTracks(found);
        setLoading(false);
      }
      setKept(found?.length ? found : null);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    // Once a visit: a renewed token is no reason to read the library again.
    if (accessToken === null || kept === undefined || fetched.current) return;
    fetched.current = true;

    const { currentUser } = createSpotifySdk(accessToken, spotifyClientId);
    const readPage = async (offset: number) => {
      const page = await currentUser.tracks.savedTracks(PAGE, offset);
      const liked = page.items.flatMap(({ track, added_at }) =>
        track?.id ? [{ id: track.id, addedAt: added_at }] : [],
      );
      return { liked, total: page.total };
    };

    (async () => {
      try {
        const newest = await readPage(0);
        let all = withNewLikes(kept ?? [], newest.liked, newest.total);
        if (!all) {
          if (!kept) setTracks(newest.liked);
          all = [...newest.liked];
          for (let from = PAGE; from < newest.total; from += PAGE * PAGES_AT_ONCE) {
            const offsets = Array.from({ length: PAGES_AT_ONCE }, (_, i) => from + i * PAGE);
            const pages = await Promise.all(
              offsets.filter((offset) => offset < newest.total).map(readPage),
            );
            all.push(...pages.flatMap((page) => page.liked));
          }
        }
        setTracks(all);
        if (all !== kept) await keepLikedSongs(userId, all);
      } catch (err) {
        // Keep showing the kept list if the refresh fails.
        console.error('Failed to read liked songs:', err);
        if (!kept) setError(err instanceof Error ? err.message : 'An error occurred');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    })();
  }, [accessToken, kept, userId]);

  return { tracks, loading, refreshing, error };
}
