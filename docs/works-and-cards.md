# Works and cards

MusicBrainz says which work a recording is of, usually the smallest piece ("Act I: Aria"), and that
work's chain of parents. It doesn't say which level of the chain a listener thinks of as one thing.
These rules decide that. They apply to every track, whether MusicBrainz linked it or we did.

## Which level becomes the card

`app/lib/musicbrainz-work-level.ts`, applied up the tree by `resolveDisplayWork` in
`musicbrainz-display-work.ts`.

MusicBrainz uses one "part of" link for three things: a movement of a sonata (one card), a piece in a
collection such as Chopin's preludes (a card each) and an aria in an act (one card for the opera). It
leaves most collection pieces untyped, exactly like movements. Rules from MusicBrainz data alone were
tried on every track in October 2026 and misfiled 600 to 1,200 of about 8,000: climbing while untyped
merges all of Chopin's nocturnes, and climbing unless numbered merges Handel's concerti grossi.

So a work climbs to its parent when something positive says it is a movement: its title starts with the
parent's, its numeral matches its position, or it is filed anywhere inside an opera, Mass, oratorio or
the like (`WHOLES_OF_NUMBERS`). A typed work with parts of its own, such as a suite, decides for
itself. The Well-Tempered Clavier's preludes and fugues stay separate on purpose.

When someone reports split movements, look at the depth of the work tree first. The lasting fix is
often a MusicBrainz edit (a missing "part of" link or work type).

## Numbers and names

- Movement numbers come only from MusicBrainz's ordering, never from track numbers.
- A part's name is cut from its title structurally: past as many colons as the parent's title has, plus
  one. No text comparison.
- One Spotify track that spans two movements is one row, "I–II."
- The same part twice in one album means two performances, so two cards.
- When MusicBrainz lists several composers, `composerOf` (`app/lib/musicbrainz.ts`) skips "additional"
  ones: Mozart's Requiem is Mozart's, not Süssmayr's. An additional composer who is also the arranger
  of an arrangement gets the credit: Richter's _Recomposed_ is Richter's.

## Tracks with no work

- Classical tracks with no MusicBrainz work make one card per Spotify album (`album:<id>`), with a
  heading per work read from the track titles.
- A track whose title gives a work card's catalogue number joins that card in album order, marked as
  unparsed. This doesn't use opus or WoO numbers, which are not unique.

## The composer's catalogue (`/catalog`)

- `catalogue-lines.ts` makes one line per catalogue number. MusicBrainz files each arrangement and
  loose movement as a work of its own, usually with its number only in the title, so they join by that.
  If the number MusicBrainz filed shares no figure with the one in the title, the title wins: some are
  filed with typing errors.
- The number shown is from the catalogue the title uses (BWV rather than BC), then the one most
  editions agree on (K. 415, not 387b).
- `catalogue-sections.ts` holds chapter names for BWV, HWV, RV, Hob. and TWV; other catalogues get
  number ranges. Add a table there for another composer.
- `mb_work_version` holds MusicBrainz's note on an arrangement and its original. Arrangements are listed
  under the original for the same composer only.
- Counts are performances (a work on an album), not MusicBrainz recordings, which are one per movement.
  Cards and counts share `musicbrainz-performances.ts`.
- Built catalogues are stored in `catalog_composer`. **Raise `STORED_VERSION` in
  `musicbrainz-composer-catalogue.ts` whenever the lines or the grouping or classical rules change**,
  then run `pnpm catalog:count --held`.

## Traps in MusicBrainz's catalogues

These look like errors and aren't: BWV is one general series plus one per edition; Köchel has several
editions; some Schubert D. numbers are noted "formerly"; a "previous attribution" composer is a real
relationship (HWV 395 is credited to Hasse, with two movements still Handel's).
