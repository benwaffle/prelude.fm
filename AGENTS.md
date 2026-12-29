# prelude.fm

A streaming front end for classical music, with Spotify as the playback backend. It matches Spotify
tracks to MusicBrainz recordings, then works, then composers, so the player can show work, movement
and performers. Next.js on Vercel, Turso (libSQL) as the database, live at https://prelude.fm.

The owner is Ben (`benwaffle`), currently the only user. This repo is public: no secrets, tokens,
database dumps or personal data in it.

## Where to read

| Doc                                                    | For                                                              |
| ------------------------------------------------------ | ---------------------------------------------------------------- |
| [docs/product.md](docs/product.md)                     | What it should become, priorities, decisions made and still open |
| [docs/data-model.md](docs/data-model.md)               | The tables and what each is the truth about                      |
| [docs/metadata-pipeline.md](docs/metadata-pipeline.md) | Matching, own work links, the MusicBrainz import                 |
| [docs/works-and-cards.md](docs/works-and-cards.md)     | How movements become cards, titles, catalogue pages              |
| [docs/classical-rule.md](docs/classical-rule.md)       | How we decide what is classical                                  |
| [docs/crawl.md](docs/crawl.md)                         | Running the Spotify crawl and what to do after it                |
| [docs/metadata-quality.md](docs/metadata-quality.md)   | Cache invariants                                                 |
| [docs/ui.md](docs/ui.md)                               | UI decisions, speed, previewing without a login                  |
| [docs/operations.md](docs/operations.md)               | Environment, database access, backups, deploys, limits           |

Read the one for the area you are changing, and update it in the same commit when you change how
something works. Docs describe how things are now; the history is in git.

## Shipping

No pull requests: push to `master`, which deploys to production.

1. `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, `pnpm build` (needs the env vars).
2. `pnpm metadata:validate` when you touched metadata code or data: hard violations must be 0.
3. Back up before changing production data or schema ([how](docs/operations.md#backups)). Schema
   changes are applied separately with `pnpm db:migrate`.
4. Push to `master`, then confirm https://prelude.fm/api/health shows your commit. A deploy can be
   refused silently ([limits](docs/operations.md#vercel)).

Ben doesn't review code and wants finished work live, so don't wait for approval to merge, migrate
or deploy once those steps pass. Short downtime is fine. Ask first about:

- **Product decisions**: what a listener sees, what counts as classical. Either decide it yourself and
  say so, or ask and wait for the answer. Never ask and then ship your own pick. When you ask,
  describe concretely what he would see under each option.
- **Anything outside this repo and its own database**: MusicBrainz edits, forum posts, pull requests
  on other projects. Those go out under his name. Keep upstream diffs minimal.

`/admin` needs Ben's Spotify login. Verify admin and player changes with scripts and a faked session
([how](docs/ui.md#previewing-without-a-login)), and say what you could not check.

## Don't paper over data issues in the UI

The metadata is incomplete and will stay that way for a while. When the UI meets a gap, it must
**show the gap**, not disguise it. The UI is how we find out what the pipeline still owes us; hiding
a gap costs us that signal and quietly lies to the reader.

Concretely, don't:

- invent a placeholder that reads like real data (`"Movement 3"`, `"Unknown performer"`, an era
  guessed from a missing birth year)
- silently drop rows we can't render: a work whose recording has no matched tracks still belongs in
  the list, marked
- substitute a proxy for a missing field and present it as the real thing (e.g. ranking by recording
  count while calling it popularity)
- imply an ordering that the data can't support

Instead: leave it blank, or label it as missing/unmatched, and keep the row visible. Preferring the
better of two _real_ values (the fullest recording of a work, the credited artist when the composer is
the only artist) is fine: that's a choice between things we actually know.

## Style

- **Prefer deleting code.** Refactors should end with fewer lines; check `git diff --shortstat`. Don't
  add an abstraction for one caller.
- Comments only for the whys that the code can't show.
- **Plain words** in the UI and in reports to Ben. No internal jargon such as "anchored" or "ledger".
- Look at UI changes in screenshots, on a phone size too, before shipping.
- User data stays in the better-auth tables only; the liked songs are read from Spotify.

## Commands

| Command                               | Does                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------- |
| `pnpm dev`                            | The app, on http://127.0.0.1:3000 (Spotify refuses `localhost`)            |
| `pnpm metadata:readiness`             | Where are we: how many tracks the player can show, and what stops the rest |
| `pnpm metadata:validate`              | Cache invariants; `--details` for samples, `--json` for machines           |
| `pnpm classical:unjudged`             | Works nobody has decided are classical or not                              |
| `pnpm admin:timings [page]`           | Time and database round trips of each admin page                           |
| `pnpm mb:ingest`, `mb:dump`, `mb:bot` | MusicBrainz backfill, bulk import, ISRC bot (a dry run by default)         |
| `pnpm spotify:crawl`                  | The bulk Spotify crawl                                                     |

Every script states its usage in its first lines. `TODO.md` is an old list of Ben's from before the
MusicBrainz pipeline, not a plan.
