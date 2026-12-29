# The Spotify crawl

`pnpm spotify:crawl` reads Spotify albums for the releases our MusicBrainz tables hold. How it works is in
[metadata-pipeline.md](metadata-pipeline.md); this is how to run it. It runs as a script from a computer
or a cloud container, never on Vercel, whose Hobby compute hours it would use up.

## Running it

1. **Check the database answers**: one `select 1`. A crawl writes a lot, and Turso can block the whole
   database, reads included, when the plan's monthly allowance is spent, which takes the site down.
   Watch the usage page in Turso; scripts can't see the month's total.
2. **Make a plan.** It needs the MusicBrainz dump and its selection (`pnpm mb:dump download`, then
   `select`; about 8 GB, up to a few hours to download):

   ```bash
   python3 scripts/plan-crawl.py --db mbdump-classical.sqlite --dump mbdump --cache crawl-cache --out plan.json
   ```

   It picks albums greedily: popular composers' works we don't hold yet, per track, before repeat
   recordings. It leaves out compilations, excerpt albums, soundtracks, mostly non-classical albums and
   whatever was already asked for. `--status` prints how much of each catalogue is held.

3. **Run it**, in batches if you like. It is resumable: rerun the same command after a stop.

   ```bash
   pnpm spotify:crawl plan --plan plan.json --batch 40 --interval-ms 350 --limit 450
   ```

## After it

In this order:

1. `pnpm metadata:rematch-albums`, then with `--apply`: matches albums still without a release to ones we
   hold, by track count and lengths.
2. `pnpm metadata:reclassify --undecided`: refreshes stored verdicts the new matches changed.
3. `pnpm classical:unjudged`, and [judge what it lists](classical-rule.md#judging-what-is-left). Ship that.
4. `pnpm catalog:count --held`: rebuilds the catalogues of composers we hold tracks of. The composer
   list shows only composers counted since their tracks arrived.
5. `pnpm mb:ingest artists` for new composers' photos.
6. `pnpm metadata:validate`.
7. `scripts/plan-crawl.py` again, to plan from what is now held.

For tracks MusicBrainz has no recording for, `pnpm metadata:track-work-links` links them straight to
works. At one MusicBrainz request a second a full pass takes hours; it resumes.

## Limits

- **Spotify's looks like a daily quota, not a speed limit.** 429s came after 7,000 to 8,000 requests in a
  day, with a Retry-After ending about 24 hours after the window's first request. Pauses between
  batches don't help. An album is about three requests, so about 2,200 albums a day. The site's match
  queue shares the key.
- **Turso** bills a write per row and per index entry; about 20 per crawled track. It returns stray
  502s, and `SQLITE_NOMEM` under many parallel jobs, so run heavy jobs a few at a time.
- **MusicBrainz's web service** answers 503 when busy, so the crawl answers searches only from our
  tables.
- With compilations left out, the 50 most popular composers top out near 80% of the works that can be
  reached on Spotify albums (estimated 2026-12-28, when 74% were held).

## Traps

- Spotify's `/albums?ids=` lists some albums with another edition's track IDs. `/albums/{id}/tracks` gives
  the album's own.
- An `isrc:` search also returns compilations. The album must carry both searched ISRCs or be about the
  release's length.
- libSQL rows are array-like, so `row.length` is the column count. Alias a column named `length`.
- Cloud containers lose their disk when replaced. The dump has to be downloaded again.
