// Usage: pnpm metadata:reclassify [--undecided]
// Re-derives stored classifications; --undecided only those not stored as classical, which is what
// a crawl or a release match can change.
// Hand decisions are never replaced.
import { defineScript } from './lib/cli';

defineScript({ options: { undecided: { type: 'boolean' } } }, async ({ options }) => {
  const [{ db }, { spotifyTrack, trackClassification }, { reclassify }, { ne }] = await Promise.all(
    [
      import('@/lib/db'),
      import('@/lib/db/schema'),
      import('@/lib/track-work-links-run'),
      import('drizzle-orm'),
    ],
  );
  const rows = options.undecided
    ? await db
        .select({ id: trackClassification.spotifyTrackId })
        .from(trackClassification)
        .where(ne(trackClassification.state, 'classical'))
    : await db.select({ id: spotifyTrack.spotifyId }).from(spotifyTrack);
  console.log(`${await reclassify(rows.map((row) => row.id))} classifications updated.`);
});
