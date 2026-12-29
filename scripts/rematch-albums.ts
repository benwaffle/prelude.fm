// Usage: pnpm metadata:rematch-albums [--apply]
// Matches albums with no MusicBrainz release to the releases our tables already hold, by track count
// and every track's length (a digital edition often has another barcode than the CD MusicBrainz
// lists). Without --apply it only lists the fits. Reads all of `mb_release_track`. Resumable.
import { defineScript } from './lib/cli';
import { retryDatabaseRequests } from './lib/retry-database';

const WORKERS = 4;

defineScript({ options: { apply: { type: 'boolean' } } }, async ({ options }) => {
  retryDatabaseRequests();
  const { albumsFittingHeldReleases, matchToHeldRelease } = await import('./lib/rematch-albums');
  const { unmatched, fits } = await albumsFittingHeldReleases();
  console.log(`${fits.length} of ${unmatched} unmatched albums fit a release we hold.`);
  if (!options.apply) {
    for (const fit of fits) {
      console.log(
        `${fit.albumId} | ${fit.title} | ${fit.tracks} tracks | ${fit.releaseMbids.join(', ')}`,
      );
    }
    return 0;
  }

  let matched = 0;
  let failed = 0;
  const queue = [...fits];
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      for (let fit = queue.shift(); fit; fit = queue.shift()) {
        try {
          const report = await matchToHeldRelease(fit);
          if (report.releaseMbid && !report.reason) matched++;
          else console.log(`${fit.albumId} | ${fit.title} | ${report.reason}`);
        } catch (error) {
          failed++;
          console.error(`${fit.albumId} | ${fit.title} | ${error}`);
        }
      }
    }),
  );
  console.log(`${matched} matched, ${failed} failed.`);
  return failed > 0 ? 1 : 0;
});
