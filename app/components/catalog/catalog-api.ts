import type {
  ArrangementRecording,
  CatalogComposer,
  CatalogLine,
  CatalogRecording,
  CatalogWorkHeader,
  WorkDetail,
  WorkSummary,
} from '@/lib/library-types';
import type { WorkSearchHit } from '@/app/actions/catalog-mb';
import type { CatalogComposerList } from '@/lib/musicbrainz-composer-catalogue';

// Routes, not server actions: Next runs a page's actions one at a time, and never caches them.
async function read<T>(path: string): Promise<T> {
  const response = await fetch(`/api/${path}`);
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  return response.json();
}

export const readComposers = () => read<CatalogComposerList>('catalog/composers');

export const readComposerWorks = (composerId: string) =>
  read<{ composer: CatalogComposer | null; lines: CatalogLine[] }>(
    `catalog/composers/${encodeURIComponent(composerId)}`,
  );

export const readWorkRecordings = (workId: string) =>
  read<{ header: CatalogWorkHeader | null; recordings: CatalogRecording[] }>(
    `catalog/works/${encodeURIComponent(workId)}`,
  );

export const readWorkArrangements = (workId: string) =>
  read<ArrangementRecording[]>(`catalog/works/${encodeURIComponent(workId)}/arrangements`);

export const searchWorks = (query: string) =>
  read<WorkSearchHit[]>(`catalog/search/works?q=${encodeURIComponent(query)}`);

export const searchComposers = (query: string) =>
  read<CatalogComposer[]>(`catalog/search/composers?q=${encodeURIComponent(query)}`);

export const readWorkPage = (workId: string, recordingId: string | null) =>
  read<WorkDetail | null>(
    `works/${encodeURIComponent(workId)}${recordingId ? `?rec=${encodeURIComponent(recordingId)}` : ''}`,
  );

export const readMoreByComposer = (workId: string) =>
  read<WorkSummary[]>(`works/${encodeURIComponent(workId)}/more`);
