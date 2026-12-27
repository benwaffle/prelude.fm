import assert from 'node:assert/strict';
import test from 'node:test';
import { shapeHeldCatalogue, type CatalogueWorkNode } from '../app/lib/musicbrainz-catalogue-shape';

/** A track on an album of its own, unless told which. */
const on = (
  spotifyTrackId: string,
  spotifyAlbumId = `album-${spotifyTrackId}`,
  trackNumber = 1,
) => ({
  spotifyTrackId,
  spotifyAlbumId,
  releaseMbid: null,
  discNumber: 1,
  trackNumber,
});

const BWV_988 = {
  workMbid: 'goldberg',
  system: 'BWV',
  number: '988',
  normalizedSystem: 'bwv',
  normalizedNumber: '988',
};

const GOLDBERG: CatalogueWorkNode[] = [
  {
    mbid: 'goldberg',
    title: 'Goldberg Variations, BWV 988',
    type: 'Theme and variations',
    parentMbid: null,
    orderingKey: null,
    composerMbid: 'bach',
  },
  {
    mbid: 'aria',
    title: 'Goldberg Variations, BWV 988: Aria',
    type: null,
    parentMbid: 'goldberg',
    orderingKey: 1,
    composerMbid: null,
  },
];

test('files a movement under the piece a reader would name', () => {
  const [shaped] = shapeHeldCatalogue(
    [{ recordingMbid: 'rec-1', workMbid: 'aria', occurrence: on('track-rec-1') }],
    GOLDBERG,
    [BWV_988],
  );

  assert.equal(shaped.mbid, 'goldberg');
  assert.deepEqual(shaped.reference, BWV_988);
  assert.equal(shaped.composerMbid, 'bach');
});

test('keeps a typed work as itself and still finds its catalogue above it', () => {
  // The catalogue must agree with the library, or a card's catalogue number would lead nowhere.
  const [shaped] = shapeHeldCatalogue(
    [{ recordingMbid: 'rec-1', workMbid: 'etude-1', occurrence: on('track-rec-1') }],
    [
      {
        mbid: 'opus-10',
        title: '12 Études, op. 10',
        type: 'Étude',
        parentMbid: null,
        orderingKey: null,
        composerMbid: 'chopin',
      },
      {
        mbid: 'etude-1',
        title: 'Étude in C major',
        type: 'Étude',
        parentMbid: 'opus-10',
        orderingKey: 1,
        composerMbid: null,
      },
    ],
    [
      {
        workMbid: 'opus-10',
        system: 'Op.',
        number: '10',
        normalizedSystem: 'op',
        normalizedNumber: '10',
      },
    ],
  );

  assert.equal(shaped.mbid, 'etude-1');
  assert.equal(shaped.reference?.number, '10');
  assert.equal(shaped.composerMbid, 'chopin');
});

test('gathers every recording of one work into one row', () => {
  const shaped = shapeHeldCatalogue(
    [
      { recordingMbid: 'rec-1', workMbid: 'aria', occurrence: on('track-rec-1') },
      { recordingMbid: 'rec-2', workMbid: 'aria', occurrence: on('track-rec-2') },
      { recordingMbid: 'rec-2', workMbid: 'aria', occurrence: on('track-rec-2') },
    ],
    GOLDBERG,
    [],
  );

  assert.equal(shaped.length, 1);
  assert.equal(shaped[0].recordingCount, 2);
  assert.equal(shaped[0].reference, null, 'no catalogue anywhere above it is null, not invented');
});

test('a work MusicBrainz has not cached stays in the list, untitled, rather than dropped', () => {
  assert.deepEqual(
    shapeHeldCatalogue(
      [{ recordingMbid: null, workMbid: 'never-fetched', occurrence: on('track-1') }],
      GOLDBERG,
      [],
    ),
    [
      {
        mbid: 'never-fetched',
        title: null,
        type: null,
        composerMbid: null,
        traditional: false,
        reference: null,
        recordingCount: 1,
      },
    ],
  );
});

test('picks the same first reference as a library card: sorted, not table order', () => {
  const [shaped] = shapeHeldCatalogue(
    [{ recordingMbid: 'rec-1', workMbid: 'aria', occurrence: on('track-1') }],
    GOLDBERG,
    [
      {
        workMbid: 'goldberg',
        system: 'Kk.',
        number: '9',
        normalizedSystem: 'kk',
        normalizedNumber: '9',
      },
      BWV_988,
    ],
  );
  assert.equal(shaped.reference?.system, 'BWV');
});

test('the movements of one album are one recording, and a second performance on it is another', () => {
  const works: CatalogueWorkNode[] = ['sonata', 'i', 'ii'].map((mbid, index) => ({
    mbid,
    title: index === 0 ? 'Trio Sonata, HWV 395' : `Trio Sonata, HWV 395: ${mbid}`,
    type: index === 0 ? 'Sonata' : null,
    parentMbid: index === 0 ? null : 'sonata',
    orderingKey: index || null,
    composerMbid: 'handel',
  }));
  const track = (workMbid: string, album: string, trackNumber: number) => ({
    recordingMbid: `${album}-${trackNumber}`,
    workMbid,
    occurrence: on(`${album}-${trackNumber}`, album, trackNumber),
  });
  const count = (...relations: ReturnType<typeof track>[]) =>
    shapeHeldCatalogue(relations, works, []).map((work) => [work.mbid, work.recordingCount]);

  assert.deepEqual(count(track('i', 'a', 1), track('ii', 'a', 2)), [['sonata', 1]]);
  assert.deepEqual(
    count(
      track('i', 'a', 1),
      track('ii', 'a', 2),
      track('i', 'a', 7),
      track('ii', 'a', 8),
      track('i', 'b', 1),
    ),
    [['sonata', 3]],
  );
});
