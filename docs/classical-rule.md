# What counts as classical

`classifyTracks` in `app/lib/musicbrainz-track-classification.ts`. The order matters:

1. **Film, TV and game scores are out**, checked first: `FILM_COMPOSERS` in `film-scores.ts`, and
   `film-score-works.json` for single scores by composers who also write concert music (Glass, Richter,
   Nyman, Einaudi). Kept on purpose: their concert works, Piazzolla's _Oblivion_, Waxman's _Carmen
   Fantasie_, and Shostakovich, Prokofiev and Khachaturian film music with opus numbers.
2. **The stored verdict** in `track_classification`, for readers. The pipeline skips this step.
3. **MusicBrainz evidence**: the work or one above it has a catalogue number or a classical type, or
   MusicBrainz catalogues other works by its composer.
4. **A listed composer** (`classical-composers.json`) credited on the Spotify track.
5. **A judgement** in `classical-judgements.json`: by track, then work, then composer.
6. Otherwise undecided: held back from the library and listed by `pnpm classical:unjudged`.

A stored verdict outranks fresh evidence when reading, so after changing a rule or removing data run
`pnpm metadata:reclassify`, or old verdicts linger.

## Judging what is left

Ben asked for this to be done by reading each work, not by another blanket rule, and without asking
him about single works. After every crawl, run `pnpm classical:unjudged`, decide each, add it to
`classical-judgements.json` with its name as the value, and ship. Judge the composer when it holds for
everything they wrote, the work otherwise, and the track when it depends on who plays (carols).

- **Classical:** concert music, art and parlour song, operetta and Neapolitan song, carols by choirs,
  and Einaudi, Richter, Glass, Arnalds, Aalampour, Piazzolla.
- **Not classical:** pop, jazz, film, TV and game tunes even when a classical player covers them, trailer
  music, folk reels, carols by pop singers, spoken narration, ambient piano playlists.

Too little is known about a few works to judge; leave those undecided.

A folk tune MusicBrainz credits to "[traditional]" is filed under its arranger when it is numbered in
that arranger's own catalogue (`mb_work.traditional`), shown as "Traditional, arr. Sibelius".

## A proposal, not decided

Ben would rather not keep a film-composer list. In October 2026 these rules were measured against 466
albums labelled by hand (10,107 classical tracks, 623 not). They showed 10,055 of the classical tracks
and none of the others, against 9,937 and 24 for the rules of the time:

1. Out when MusicBrainz types the release group as a soundtrack or Spotify's album title says so,
   unless the track title has a catalogue number.
2. In with MusicBrainz evidence, a catalogue number, key or movement numeral in the title, or a
   credited artist born before 1900.
3. In when most of the album is.
4. In for a short list of about 16 living composers.

MusicBrainz genres don't help: Zimmer and Williams are tagged "classical". It also needs two things we
don't store: the release's soundtrack type and birth years for every credited artist. Don't build it
without Ben's answer.
