// Judged one by one from the titles and credits (Claude, at Ben's request, 2026-12-27) where
// MusicBrainz and our composer list don't settle it.
// Asked last, so it only fills gaps. A performance outranks its work, a work its composer: Adam's
// "O Holy Night" is judged track by track, since pop singers record it too. `pnpm
// classical:unjudged` lists what is still undecided.
import JUDGEMENTS from './classical-judgements.json';
import { ancestry } from './musicbrainz-work-tree';

type Judged = { classical: Record<string, string>; notClassical: Record<string, string> };
const { tracks, works, composers }: Record<'tracks' | 'works' | 'composers', Judged> = JUDGEMENTS;

export type Judgement = { state: 'classical' | 'not_classical'; reason: string };

function verdict(judged: Judged, ids: string[], of: string): Judgement | null {
  for (const id of ids) {
    if (id in judged.classical) {
      return { state: 'classical', reason: `judged classical by ${of}: ${judged.classical[id]}` };
    }
  }
  for (const id of ids) {
    if (id in judged.notClassical) {
      return {
        state: 'not_classical',
        reason: `judged not classical by ${of}: ${judged.notClassical[id]}`,
      };
    }
  }
  return null;
}

export function judgementOf(
  spotifyTrackId: string,
  workMbids: string[],
  workByMbid: Map<
    string,
    { mbid: string; parentMbid: string | null; composerMbid?: string | null }
  >,
): Judgement | null {
  const chain = workMbids.flatMap((workMbid) => ancestry(workMbid, workByMbid));
  return (
    verdict(tracks, [spotifyTrackId], 'performance') ??
    verdict(
      works,
      chain.map((work) => work.mbid),
      'work',
    ) ??
    verdict(
      composers,
      chain.flatMap((work) => (work.composerMbid ? [work.composerMbid] : [])),
      'composer',
    )
  );
}
