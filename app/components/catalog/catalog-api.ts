import type {
  ArrangementRecording,
  CatalogComposer,
  CatalogLine,
  CatalogRecording,
  CatalogWorkHeader,
} from '@/lib/library-types';
import type { CatalogComposerList } from '@/lib/musicbrainz-composer-catalogue';

// Routes, not server actions: Next runs a page's actions one at a time, so these would wait for
// the whole library to be matched first.
async function read<T>(path: string): Promise<T> {
  const response = await fetch(`/api/catalog/${path}`);
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  return response.json();
}

export const readComposers = () => read<CatalogComposerList>('composers');

export const readComposerWorks = (composerId: string) =>
  read<{ composer: CatalogComposer | null; lines: CatalogLine[] }>(
    `composers/${encodeURIComponent(composerId)}`,
  );

export const readWorkRecordings = (workId: string) =>
  read<{ header: CatalogWorkHeader | null; recordings: CatalogRecording[] }>(
    `works/${encodeURIComponent(workId)}`,
  );

export const readWorkArrangements = (workId: string) =>
  read<ArrangementRecording[]>(`works/${encodeURIComponent(workId)}/arrangements`);
