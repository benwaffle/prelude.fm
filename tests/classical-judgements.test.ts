import assert from 'node:assert/strict';
import test from 'node:test';
import { judgementOf } from '../app/lib/classical-judgements';
import JUDGEMENTS from '../app/lib/classical-judgements.json';

const idOf = (judged: Record<string, string>, label: RegExp) => {
  const found = Object.entries(judged).find(([, name]) => label.test(name));
  assert.ok(found, `no judgement matches ${label}`);
  return found[0];
};
const ARNALDS_BURNT = idOf(JUDGEMENTS.works.notClassical, /Arnalds: Burnt/);
const GODOWSKY = idOf(JUDGEMENTS.composers.classical, /Godowsky/);
const works = new Map(
  [
    { mbid: 'part', parentMbid: 'whole', composerMbid: null },
    { mbid: 'whole', parentMbid: null, composerMbid: GODOWSKY },
    { mbid: ARNALDS_BURNT, parentMbid: null, composerMbid: GODOWSKY },
  ].map((work) => [work.mbid, work]),
);

test('a movement takes the judgement of the composer of its whole work', () => {
  assert.equal(judgementOf('track', ['part'], works)?.state, 'classical');
});

test('a judged work outranks its composer, and a judged performance its work', () => {
  assert.equal(judgementOf('track', [ARNALDS_BURNT], works)?.state, 'not_classical');
  const performance = idOf(JUDGEMENTS.tracks.classical, /./);
  assert.equal(judgementOf(performance, [ARNALDS_BURNT], works)?.state, 'classical');
});

test('nothing judged is no answer, not a guess', () => {
  assert.equal(judgementOf('track', ['unknown'], works), null);
});

test('no id is judged both ways', () => {
  for (const judged of Object.values(JUDGEMENTS)) {
    const both = Object.keys(judged.classical).filter((id) => id in judged.notClassical);
    assert.deepEqual(both, []);
  }
});
