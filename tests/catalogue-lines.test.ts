import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogueLines } from '@/lib/catalogue-lines';
import { sectionsByNumber } from '@/lib/catalogue-sections';
import { splitCatalogueReference } from '@/lib/musicbrainz-catalogue';

function lines(rows: [title: string, references: string[], recordings?: number][]) {
  return catalogueLines(
    rows.map(([title, references, recordingCount = 0]) => ({
      work: {
        id: title,
        title,
        nickname: null,
        catalog: references[0] ?? null,
        year: null,
        genre: null,
        movementCount: 0,
        recordingCount,
        availability: recordingCount > 0 ? 'playable' : 'unmatched',
        inMusicBrainz: true,
      },
      references: references.map((reference) => splitCatalogueReference('', reference)!),
    })),
  );
}

const shape = (rows: Parameters<typeof lines>[0]) =>
  lines(rows).map((line) => [
    line.system && `${line.system} ${line.number}`,
    line.work.title,
    line.others.map((work) => work.title),
  ]);

test('arrangements and loose movements sit under the work their title numbers', () => {
  assert.deepEqual(
    shape([
      ['Cello Suite solo no. 1 major, BWV 1007', []],
      ['Suite for Cello solo no. 1, BWV 1007', ['BWV 1007']],
      ['Suite, BWV 1007: Prélude (arr. for guitar)', [], 9],
      ['Concerto in C minor, BWV 1060R', []],
      ['Concerto, BWV 1060', ['BWV 1060']],
      ['Kantate, BWV 68', ['BC A 86', 'BWV 68']],
      ['The Well-Tempered Percussion', []],
    ]),
    [
      ['BWV 68', 'Kantate, BWV 68', []],
      [
        'BWV 1007',
        'Suite for Cello solo no. 1, BWV 1007',
        ['Cello Suite solo no. 1 major, BWV 1007', 'Suite, BWV 1007: Prélude (arr. for guitar)'],
      ],
      ['BWV 1060', 'Concerto, BWV 1060', ['Concerto in C minor, BWV 1060R']],
      [null, 'The Well-Tempered Percussion', []],
    ],
  );
});

test('each work of an opus has its line; a piece of a work does not', () => {
  assert.deepEqual(
    shape([
      ['6 String Quartets, op. 18', ['op. 18']],
      ['String Quartet, op. 18 no. 1', ['op. 18']],
      ['String Quartet, op. 18 no. 2', ['op. 18']],
      ['Eroica, op. 55', ['op. 55']],
      ['Eroica, op. 55: No. 2', []],
      ['Dances, WoO 1', ['WoO 1']],
      ['Dances, WoO 2', ['WoO 2']],
    ]).map(([number, , others]) => [number, others?.length]),
    [
      ['op. 18', 0],
      ['op. 18 no. 1', 0],
      ['op. 18 no. 2', 0],
      ['op. 55', 1],
      ['WoO 1', 0],
      ['WoO 2', 0],
    ],
  );
});

test('Köchel’s editions meet on the number most of them use', () => {
  assert.deepEqual(
    shape([
      ['Concerto no. 13, K. 387b/415', ['K. 387b', 'K. 415', 'KV 415']],
      ['Concerto no. 13, K. 387b: I. Allegro', []],
      ['Symphony no. 41, K. 551', ['K. 551', 'KV 551']],
    ]),
    [
      ['K. 415', 'Concerto no. 13, K. 387b/415', ['Concerto no. 13, K. 387b: I. Allegro']],
      ['K. 551', 'Symphony no. 41, K. 551', []],
    ],
  );
});

test('a letter’s case tells Telemann’s major keys from his minor ones', () => {
  assert.equal(
    lines([
      ['Suite in A major, TWV 55:A1', ['TWV 55:A1']],
      ['Suite in A minor, TWV 55:a1', ['TWV 55:a1']],
    ]).length,
    2,
  );
});

test('sections follow the chapters of the catalogue, and works with no number stay', () => {
  const bach = sectionsByNumber(
    lines([
      ['Cantata, BWV 2', ['BWV 2']],
      ['Toccata, BWV 565', ['BWV 565']],
      ['Fugue, BWV Anh. 90', ['BWV Anh. 90']],
      ['Untraced', []],
    ]),
  );
  assert.deepEqual(
    bach.map((section) => [section.name, section.range]),
    [
      ['Cantatas', 'BWV 1–224'],
      ['Organ', 'BWV 525–771'],
      ['Appendix', 'BWV Anh.'],
      ['Form not recorded', 'no number'],
    ],
  );
  const haydn = sectionsByNumber(
    lines([
      ['Sonata, Hob. XVI:52', ['Hob. XVI:52']],
      ['Quartet, Hob. III:1', ['Hob. III:1']],
    ]),
  );
  assert.deepEqual(
    haydn.map((section) => section.name),
    ['String quartets', 'Piano sonatas'],
  );
});
