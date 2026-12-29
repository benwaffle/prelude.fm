# Operations

## Environment

Scripts read `.env.local` or the shell. On Ben's Mac, direnv loads `.envrc` from `~/dev/classical`; copy
it into a new worktree. Neither file is in git, and neither belongs there.

| Variable                                                                              | For                                                              |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`                                              | The database (`spotify-classical`); needed by every script       |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`                                          | Sign-in, the match queue, the crawl                              |
| `NEXT_PUBLIC_SPOTIFY_CLIENT_ID`                                                       | The same ID, for the browser                                     |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`                                               | Sessions                                                         |
| `CRON_SECRET`                                                                         | Calling `/api/cron/*`                                            |
| `MUSICBRAINZ_CLIENT_ID`, `MUSICBRAINZ_CLIENT_SECRET`, `MUSICBRAINZ_BOT_REFRESH_TOKEN` | The bot, `prelude_fm_bot`; `pnpm mb:authorise` renews the token  |
| `MUSICBRAINZ_CONTACT`                                                                 | Optional; the contact in requests, https://prelude.fm by default |

An agent without a secret should ask Ben to add it to its environment, never to paste it in a chat.

**In a cloud container behind a proxy**, Node ignores the proxy and fails with `ENOTFOUND` unless it is
run with `NODE_USE_ENV_PROXY=1` and `NODE_EXTRA_CA_CERTS=<the proxy's CA bundle>`. If the proxy adds
credentials itself, give the token variables any dummy value. Long runs lose a request now and then;
`scripts/lib/retry-database.ts` retries them, and the long scripts resume.

## Database

`turso db shell spotify-classical "<query>"`, or without the CLI:

```bash
curl -sS "${TURSO_DATABASE_URL/libsql:/https:}/v2/pipeline" -H "Authorization: Bearer $TURSO_AUTH_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"requests":[{"type":"execute","stmt":{"sql":"select count(*) from spotify_album"}},{"type":"close"}]}'
```

The `mb_*` tables hold millions of rows and Turso bills rows read, so don't scan them casually.
`pnpm db:migrate` applies new migrations to a database that has the earlier ones. The first migrations
don't replay on an empty one; tests build theirs from `schema.ts` (`tests/helpers/test-database.ts`).

### Backups

Before any change to production data or schema:

```bash
pnpm db:backup                    # everything but the MusicBrainz copy and the search indexes
pnpm db:backup --table mb_work    # the tables you will touch, when they are mb_* ones
```

It writes gzipped JSON lines to `backups/`, which git ignores: a line with the table's name and SQL, then
its rows. **The default backup holds live login tokens** (`account`, `session`): never commit, print or
upload it. Agents on a disposable machine should copy it somewhere that lasts and say where.

### Turso's limits

"SQL read operations are forbidden" (code `BLOCKED`) means the plan's allowance is spent. The whole site
is down until Ben raises the plan or the month resets. Check this first when health answers 500 or not at
all.

## Vercel

Project `prelude-fm`, on the Hobby plan.

- **100 deployments a day**, rolling, previews included. A refused one leaves only a "Vercel" commit
  status saying it was rate limited, with production still on the old commit. The next accepted push
  brings everything. Push to `master` in batches on busy days.
- **Function storage** (10 GB) counts every deployment still kept. `next.config.ts` swaps in libSQL's web
  client, which took functions from about 23 MB to 2 MB. Don't import native modules into app code.
- **Compute is small**, so bulk work runs as scripts.
- A build now and then fails to fetch a Google font. Run it again.

## Scheduled jobs

`/api/cron/invariants` at 04:00 UTC and `/api/cron/match-queue` at 06:00 UTC (`vercel.json`). Health turns
amber when an invariant check is stale. Either can be run from Vercel's Cron Jobs page, or by calling it
with `CRON_SECRET`.

## MusicBrainz

- One request a second for everybody. All traffic goes through `app/lib/musicbrainz-gateway.ts`, which
  shares that budget between the site, backfills and the bot, and has a kill switch in the admin header.
- Its API accepts ISRCs and barcodes. Releases, work links and URLs can only be entered by a person in
  its web editor, and it doesn't report the status of an edit.
- `pnpm mb:ingest refresh` re-reads releases after edits there; Admin > Tools > Refresh a work re-reads one
  work and its parents.
