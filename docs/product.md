# Product

## Direction

A classical player for everyone, an alternative to Idagio and Apple Music Classical, with both your
own library and discovery (Spotify's balance is the model).

- **Data goal:** every classical album on the streaming services indexed and understood (work, form,
  performers), and full composer catalogues, including works with no recording.
- **Our own index is the source of truth.** MusicBrainz is an input. Contributing back is welcome and
  optional, and nothing here waits for it.
- **Database first** (since 2026-10-25): import MusicBrainz's classical part, crawl Spotify, then add
  other services' tracks. Apple Music is the intended second provider, since Spotify's development
  mode allows only five users.
- **Crawl order:** a full catalogue (every BWV number) before more recordings of one work; most
  popular composers first; no compilations.
- Later: discovery, sheet music that follows along (IMSLP links are on work pages now). Composer
  biographies and programme notes matter less.

## How it should work

- The home page is the user's liked songs, grouped by work and recording, matched to works. Liking a
  single movement is normal, so cards show the liked movements and how many others there are.
- A catalogue number leads to the work's other recordings; a composer leads to their works. A
  recording's movements always stay together.
- Search finds composers and works. When a composer matches, show the composer, with their works
  behind "Show N works".
- Tracks we can't match stay visible as album cards, never dropped.

## Decided

- Film, TV and game scores are not part of the catalogue, whoever wrote them or plays them.
- Works the rules can't settle are read and judged one at a time ([how](classical-rule.md)).
- No MusicBrainz links or buttons on player pages. MusicBrainz tools live in `/admin`.
- `/admin` is one home page with a sub-page per list or tool, used on desktop only: hover details are
  fine there, tooltips must be instant, and external links are underlined with a ↗ and their site's
  icon.
- No shuffle.
- Dropped, don't bring back: a separate MusicBrainz release for albums whose track order differs from
  the release we match.

## Open (Ben's call)

- Whether to replace the film-composer and classical-composer lists with evidence rules
  ([the proposal](classical-rule.md#a-proposal-not-decided)).
- Russian and Japanese composers show in their own script, MusicBrainz's main name.
  `mb_artist.sort_name` holds a Latin form.
- Buttons to mark a MusicBrainz submission rejected or withdrawn. MusicBrainz has no API for an edit's
  status, so nothing sets those outcomes today.
- Whether seeded releases credit the composer or the performers as track artist
  (`TRACK_CREDIT_MODE` in `app/lib/release-seeding.ts`).
