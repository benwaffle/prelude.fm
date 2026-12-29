# UI

## Decisions

- Movements in the player's scrubber are named, not just numbered.
- Cards list the liked movements with "+ N other movements". Covers are one size (96px).
- Tracks that only have Spotify titles sit under one heading per part, with one note above the list
  rather than a label on each row.
- Gap notes are in plain words, folded to one line.
- Works matched by us rather than MusicBrainz say "Work matched by prelude.fm".
- Lining figures everywhere: Cormorant's old-style 1 and 0 read as I and o in "RV 1".
- Composer photos come from the Spotify artist MusicBrainz links (`mb_artist.spotify_artist_id`), never
  from a name match: names differ by script and Spotify has duplicates. No link, no photo, initials.
- Performers fall back to the artists Spotify credits on at least half of a card's tracks, with no
  roles claimed.
- The timeline draws a missing death year as an open-ended bar, "no death year on record", not "living".
- On phones a tap plays; with a mouse, click selects and double-click plays. Each catalogue level is a
  history step, so back works.

Ben sends screenshots of what is wrong. Fix those; long loops of automated design review found less than
his own screenshots did.

## Speed

- **The library is the heavy page**: up to 1,700 cards. It draws 40 at a time. Don't add DOM writes per
  frame, and keep card props memoised: a change in the player context re-renders every consumer.
- **Read through GET/POST routes, not server actions.** Next runs a page's actions one at a time, so
  they queue behind the slowest.
- **Latency is round trips to Turso.** Prefer one recursive query or parallel reads over a chain.
  `packed()` (`app/lib/db/packed.ts`) returns thousands of rows two to four times sooner.
- The device keeps the last library and shows it at once. **Raise `LIBRARY_SHAPE` in
  `app/lib/liked-songs-cache.ts` whenever `/api/library`'s answer changes shape.**
- Admin list pages read only their own list; measure with `pnpm admin:timings`.

## Playback

Spotify plays in its own iframe, and Firefox on Android gives the media notification to whichever frame
most recently became audible. `app/lib/use-media-session.ts` therefore loops an inaudible sound
(`public/inaudible.flac`) and restarts it after Spotify starts or changes track. It looks removable and
isn't.

Spotify tokens are renewed about five minutes before they expire, checked each minute and when the tab
returns.

## Previewing without a login

The library, catalogue and work pages need no Spotify account if Playwright answers for it. Run
`pnpm dev` with the real database's URL and token (the app's libSQL client is the web one, so it can't
read a `file:` database) and dummy Spotify and better-auth variables, then route:

| Request                                          | Answer                                                                                  |
| ------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `**/api/session`                                 | a `Viewer` (`app/lib/viewer.ts`) with a made-up user and token                          |
| `https://api.spotify.com/v1/me/tracks*`          | saved tracks with real track IDs from `spotify_track`                                   |
| `https://sdk.scdn.co/spotify-player.js`          | a script defining a fake `Spotify.Player` that emits `ready` and `player_state_changed` |
| `PUT https://api.spotify.com/v1/me/player/play*` | 204, and have the fake player emit that track                                           |

`/api/library` takes track IDs and needs no login. Take phone and desktop screenshots. Include a work with
no movement numbers (HWV 46a, `/work/08d743b7-159a-4176-bc1f-a4dc5aeb84c6`) and an album card, which have
broken unnoticed before.

Turbopack doesn't pick up edits to `app/globals.css`: delete `.next/dev` and restart.
