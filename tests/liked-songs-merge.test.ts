import assert from 'node:assert/strict';
import test from 'node:test';
import { withNewLikes } from '@/lib/liked-songs-merge';

const likes = (...ids: string[]) => ids.map((id) => ({ id, addedAt: `at ${id}` }));
const kept = likes('d', 'c', 'b', 'a');

test('an unchanged library is the kept one', () => {
  assert.equal(withNewLikes(kept, likes('d', 'c'), 4), kept);
});

test('new likes go in front', () => {
  assert.deepEqual(
    withNewLikes(kept, likes('f', 'e', 'd'), 6),
    likes('f', 'e', 'd', 'c', 'b', 'a'),
  );
});

test('anything else is read again', () => {
  assert.equal(withNewLikes([], likes('a'), 1), null, 'nothing kept');
  assert.equal(withNewLikes(kept, likes('d', 'c'), 3), null, 'an older like was removed');
  assert.equal(withNewLikes(kept, likes('c', 'b'), 3), null, 'the newest like was removed');
  assert.equal(withNewLikes(kept, likes('d', 'b', 'a'), 4), null, 'the lists disagree');
  assert.equal(withNewLikes(kept, likes('g', 'f'), 7), null, 'more new likes than one page');
});
