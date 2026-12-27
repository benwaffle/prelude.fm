// What one performance of a work is. The library's cards and the catalogue's counts both ask here, so
// a work never says four recordings and lists one.

export type TrackOccurrence = {
  spotifyTrackId: string;
  spotifyAlbumId: string;
  releaseMbid: string | null;
  discNumber: number;
  trackNumber: number;
};

export type PerformanceMember = {
  recording: { recordingMbid: string };
  work: { relatedWorkMbid: string };
  occurrence: Omit<TrackOccurrence, 'spotifyAlbumId' | 'releaseMbid'>;
};

// MusicBrainz's release where we have one, since two Spotify albums can be one release; else the
// Spotify album.
export function issueOf(
  occurrence: Pick<TrackOccurrence, 'releaseMbid' | 'spotifyAlbumId'>,
): string {
  return occurrence.releaseMbid ?? `spotify:${occurrence.spotifyAlbumId}`;
}

// A reissue or regional edition can be one release on two Spotify albums; list the recording once,
// preferring the liked file.
function onePerRecording<M extends PerformanceMember>(
  members: M[],
  likedTrackIds: Set<string>,
): M[] {
  const byRecording = new Map<string, M>();
  for (const member of members) {
    const key = `${member.recording.recordingMbid}:${member.work.relatedWorkMbid}`;
    const kept = byRecording.get(key);
    if (
      !kept ||
      (!likedTrackIds.has(kept.occurrence.spotifyTrackId) &&
        likedTrackIds.has(member.occurrence.spotifyTrackId))
    ) {
      byRecording.set(key, member);
    }
  }
  return members.filter(
    (member) =>
      byRecording.get(`${member.recording.recordingMbid}:${member.work.relatedWorkMbid}`) ===
      member,
  );
}

// A part repeating on one issue means two performances, so the card splits into runs of consecutive
// tracks. Two tracks of one part side by side ("Ia", "Ib") stay one performance.
export function separatePerformances<M extends PerformanceMember>(
  cards: Map<string, M[]>,
  /** The works with parts of their own. */
  sectionsOf: (members: M[]) => Set<string>,
  likedTrackIds: Set<string> = new Set(),
): Map<string, M[]> {
  const separated = new Map<string, M[]>();
  for (const [cardKey, all] of cards) {
    const members = onePerRecording(all, likedTrackIds);
    // Tracks filed under a whole act are each a piece of it, not repeats of it.
    const sections = sectionsOf(all);
    const parts = members
      .map((member) => member.work.relatedWorkMbid)
      .filter((part) => !sections.has(part));
    if (new Set(parts).size === parts.length) {
      separated.set(cardKey, members);
      continue;
    }
    const byTrack = [...members].sort(
      (left, right) =>
        left.occurrence.discNumber - right.occurrence.discNumber ||
        left.occurrence.trackNumber - right.occurrence.trackNumber,
    );
    let run: M[] = [];
    const flush = () => {
      if (run.length === 0) return;
      const first = run[0].occurrence;
      separated.set(`${cardKey}:${first.discNumber}-${first.trackNumber}`, run);
      run = [];
    };
    for (const member of byTrack) {
      const previous = run.at(-1)?.occurrence;
      // An opera runs on from one disc to the next.
      const adjacent =
        previous &&
        ((previous.discNumber === member.occurrence.discNumber &&
          member.occurrence.trackNumber - previous.trackNumber <= 1) ||
          (member.occurrence.discNumber === previous.discNumber + 1 &&
            member.occurrence.trackNumber === 1));
      if (!adjacent) flush();
      run.push(member);
    }
    flush();
  }
  return separated;
}
