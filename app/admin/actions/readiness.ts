'use server';

import type { ReadinessFunnel } from '@/lib/catalogue-readiness';
import { contributionCounts, type ContributionCounts } from '@/lib/gaps/counts';
import { albumWindowView, readAlbumWindow, type AlbumWindowView } from '@/lib/gaps/album-window';
import { loadReadinessFunnel } from '../lib/catalogue-readiness-load';
import { checkAuth } from './auth';

type Loaded<T> = { value: T; error: null } | { value: null; error: string };

function settle<T>(read: Promise<T>): Promise<Loaded<T>> {
  return read.then(
    (value) => ({ value, error: null }),
    (error: unknown) => ({
      value: null,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}

// One action, not two: Next runs a page's server actions serially. Each half arrives when it is
// ready (the lists' counts seconds before the funnel) and fails on its own.
// Both cover one window of albums (`from`, in Spotify ID order), never the whole library.
export async function getAdminHome(from: string | null = null): Promise<{
  window: AlbumWindowView;
  funnel: Promise<Loaded<ReadinessFunnel>>;
  counts: Promise<Loaded<ContributionCounts>>;
}> {
  await checkAuth();
  const window = await readAlbumWindow(from);
  return {
    window: albumWindowView(window),
    funnel: settle(loadReadinessFunnel(window.albumIds)),
    counts: settle(contributionCounts(window.albumIds)),
  };
}
