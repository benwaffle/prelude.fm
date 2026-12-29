// Usage: pnpm catalog:count [--held] [--budget <rows>] [--minutes <n>] [--concurrency <n>]
// Counts the composer list (`catalog_composer`): composers never counted first, then those counted
// longest ago. The daily cron does a slice; this is for catching up in one go (after a dump
// import). --held counts only composers of works we hold a track of, which is enough after a crawl or
// a rule change. Without a budget it counts every composer once, which reads about the whole library.
import { defineScript } from './lib/cli';

const BATCH = 1500;

async function composersOfHeldWorks(): Promise<string[]> {
  const [{ db }, { chunksOf, jsonList }, { heldWorkLinks }, { mbWork, spotifyTrack }, { sql }] =
    await Promise.all([
      import('@/lib/db'),
      import('@/lib/db/chunked'),
      import('@/lib/db/held-work-links'),
      import('@/lib/db/schema'),
      import('drizzle-orm'),
    ]);
  const tracks = await db.select({ id: spotifyTrack.spotifyId }).from(spotifyTrack);
  const works = new Set<string>();
  for (const chunk of chunksOf(tracks, BATCH)) {
    for (const link of await heldWorkLinks({ tracks: chunk.map((track) => track.id) })) {
      works.add(link.workMbid);
    }
  }
  const composers = await db
    .selectDistinct({ mbid: mbWork.composerMbid })
    .from(mbWork)
    .where(sql`${mbWork.mbid} in (${jsonList(works)})`);
  return composers.flatMap((composer) => composer.mbid ?? []);
}

defineScript(
  {
    options: {
      held: { type: 'boolean' },
      budget: { type: 'integer', min: 1 },
      minutes: { type: 'integer', min: 1 },
      concurrency: { type: 'integer', min: 1, default: 16 },
    },
  },
  async ({ options }) => {
    const { refreshCatalogComposers } = await import('@/lib/musicbrainz-composer-catalogue');
    const started = Date.now();
    const composerMbids = options.held ? await composersOfHeldWorks() : undefined;
    const result = await refreshCatalogComposers({
      budgetRows: options.budget,
      timeMs: options.minutes && options.minutes * 60_000,
      concurrency: options.concurrency,
      composerMbids,
    });
    console.log(
      `Counted ${result.counted.toLocaleString('en')} composers, about ${result.rowsRead.toLocaleString('en')} rows read, in ${Math.round((Date.now() - started) / 1000)}s. ${result.uncounted.toLocaleString('en')} not counted yet.`,
    );
    return 0;
  },
);
