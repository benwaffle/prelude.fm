'use client';

import type { ReactNode } from 'react';
import { useServerQuery } from '@/lib/use-server-query';
import { readWorkArrangements } from '../catalog/catalog-api';
import { LoadFailure } from '../LoadFailure';
import { Badge, RecordingTile } from './RecordingTile';

/** Recordings of the work arranged for other forces; nothing at all when there are none. */
export function Arrangements({
  workId,
  layout,
  heading,
}: {
  workId: string;
  layout: 'grid' | 'row';
  heading: (count: number) => ReactNode;
}) {
  const query = useServerQuery(() => readWorkArrangements(workId), [workId]);
  if (query.status === 'loading') return null;
  if (query.status === 'error') {
    return (
      <LoadFailure
        className="px-[26px] py-4 max-[900px]:px-4"
        what="this work’s arrangements"
        error={query.message}
        onRetry={query.retry}
      />
    );
  }
  if (query.data.length === 0) return null;
  const tiles = (as: 'grid' | 'row') =>
    query.data.map((recording) => (
      <RecordingTile
        key={`${recording.workId} ${recording.recordingId}`}
        workId={recording.workId}
        recording={recording}
        layout={as}
        badge={recording.version && <Badge>{recording.version}</Badge>}
      />
    ));
  return (
    <section className={layout === 'grid' ? 'pt-[30px] pb-[6px]' : undefined}>
      {heading(query.data.length)}
      {layout === 'row' ? (
        tiles('row')
      ) : (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-[22px] pt-[18px] pb-1 max-[900px]:hidden">
            {tiles('grid')}
          </div>
          {/* A phone lists them, as it does the other recordings. */}
          <div className="-mx-4 pt-2 min-[901px]:hidden">{tiles('row')}</div>
        </>
      )}
    </section>
  );
}
