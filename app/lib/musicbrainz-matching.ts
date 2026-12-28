// Kept apart from the DB so the rules can be tested. Every rule exists to refuse: a wrong release
// silently attaches every track to the wrong recording.
import { titleLikeness } from './release-seed';
import { requestsSpent, type MbRelease, type MusicBrainzSource } from './musicbrainz-source';

export type AlbumIdentity = {
  spotifyId: string;
  title: string;
  upc: string | null;
  mbReleaseId: string | null;
};

export type AlbumTrack = {
  spotifyId: string;
  title: string;
  discNumber: number;
  trackNumber: number;
  durationMs: number;
  isrc: string | null;
  /** Narrows a title search. */
  artistNames?: string[];
};

// 5s when identifying a release. 15s when anchoring to an identified one: the whole tracklist is
// the evidence, and CD masters and Spotify transfers routinely differ by several seconds of lead-in
// and fade.
const RELEASE_TOLERANCE_MS = 5_000;
export const POSITION_TOLERANCE_MS = 15_000;

/** Title plus track count alone is not enough: two editions of the same album share both. */
const MIN_TIMED_FRACTION = 0.8;

const MAX_CANDIDATES = 4;
const MAX_SEARCH_ARTISTS = 5;

export type ReleaseMatch = {
  releaseMbid: string;
  matchedBy: 'known' | 'spotify_link' | 'barcode' | 'title_duration';
  requests: number;
};

export type ReleaseMatchFailure = {
  releaseMbid: null;
  reason: 'no_barcode_match' | 'ambiguous' | 'not_found';
  candidates: string[];
  requests: number;
};

const normaliseBarcode = (value: string | null | undefined) =>
  (value ?? '').trim().replace(/^0+/, '');

/** The fraction rule stops a release with no durations from passing on title and count alone. */
export function releaseFitsAlbum(
  tracks: AlbumTrack[],
  release: MbRelease,
  toleranceMs = RELEASE_TOLERANCE_MS,
): boolean {
  if (release.tracks.length !== tracks.length) return false;

  const ordered = [...tracks].sort(
    (a, b) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber,
  );
  const mbOrdered = [...release.tracks].sort(
    (a, b) => a.medium - b.medium || a.position - b.position,
  );

  let timed = 0;
  for (let i = 0; i < ordered.length; i++) {
    const length = mbOrdered[i].length ?? mbOrdered[i].recording.length;
    if (length == null) continue;
    timed++;
    if (Math.abs(length - ordered[i].durationMs) > toleranceMs) return false;
  }

  return timed >= Math.ceil(ordered.length * MIN_TIMED_FRACTION);
}

// Releases sharing a barcode or a link are usually territories with the same recordings, so they
// are one answer only when their recording sets agree.
async function interchangeable(
  source: MusicBrainzSource,
  candidates: string[],
): Promise<{ same: boolean; requests: number }> {
  let requests = 0;
  const sets: string[][] = [];
  for (const candidate of candidates) {
    const ids = await source.releaseRecordingIds(candidate);
    requests += requestsSpent(ids);
    sets.push(ids);
  }
  const first = sets[0].join('|');
  return { same: sets[0].length > 0 && sets.every((set) => set.join('|') === first), requests };
}

/** Whoever is credited on most of the album; an opera's one-scene singers would drown them out. */
function mainArtists(tracks: AlbumTrack[]): string[] {
  const credited = new Map<string, number>();
  for (const name of tracks.flatMap((track) => track.artistNames ?? [])) {
    credited.set(name, (credited.get(name) ?? 0) + 1);
  }
  return [...credited]
    .sort(([, left], [, right]) => right - left)
    .slice(0, MAX_SEARCH_ARTISTS)
    .map(([name]) => name);
}

// MusicBrainz's own link from a release to this Spotify album first: it states the identity, where
// a barcode or a title only suggests it. Then barcode, then title and track count narrow, and
// durations decide.
export async function findReleaseForAlbum(
  source: MusicBrainzSource,
  album: AlbumIdentity,
  tracks: AlbumTrack[],
): Promise<ReleaseMatch | ReleaseMatchFailure> {
  if (album.mbReleaseId) {
    return { releaseMbid: album.mbReleaseId, matchedBy: 'known', requests: 0 };
  }

  let requests = 0;

  // Several linked releases that differ fall through to the barcode, which may still tell them
  // apart.
  const linked = (await source.releasesLinkedToSpotifyAlbum?.(album.spotifyId)) ?? [];
  if (linked.length === 1) {
    return { releaseMbid: linked[0], matchedBy: 'spotify_link', requests };
  }
  if (linked.length > 1 && linked.length <= MAX_CANDIDATES) {
    const check = await interchangeable(source, linked);
    requests += check.requests;
    if (check.same) return { releaseMbid: linked[0], matchedBy: 'spotify_link', requests };
  }

  const barcode = normaliseBarcode(album.upc);
  if (barcode) {
    const candidates = await source.releasesByBarcode(barcode);
    requests += requestsSpent(candidates);

    if (candidates.length === 1) {
      return { releaseMbid: candidates[0], matchedBy: 'barcode', requests };
    }

    if (candidates.length > 1 && candidates.length <= MAX_CANDIDATES) {
      const check = await interchangeable(source, candidates);
      requests += check.requests;
      if (check.same) {
        return { releaseMbid: candidates[0], matchedBy: 'barcode', requests };
      }
      return { releaseMbid: null, reason: 'ambiguous', candidates, requests };
    }

    if (candidates.length > MAX_CANDIDATES) {
      return { releaseMbid: null, reason: 'ambiguous', candidates, requests };
    }
  }

  const shortlist = await source.searchReleases(album.title, tracks.length, mainArtists(tracks));
  requests += requestsSpent(shortlist);

  const fits = new Map<string, string>();
  for (const candidate of shortlist.slice(0, MAX_CANDIDATES)) {
    const release = await source.releaseWithRecordings(candidate);
    requests += requestsSpent(release);
    if (!release || !releaseFitsAlbum(tracks, release)) continue;
    // One or two durations can agree by chance; the title has to as well.
    if (tracks.length < 3 && titleLikeness(album.title, release.title) === 'different') continue;
    // Editions of the same recordings are one answer, as they are under one barcode.
    const recordings = release.tracks.map((track) => track.recording.id).join('|');
    if (!fits.has(recordings)) fits.set(recordings, candidate);
    // Two that differ are two editions; choosing between them would be a coin toss.
    if (fits.size > 1) break;
  }

  const candidates = [...fits.values()];
  if (candidates.length === 1) {
    return { releaseMbid: candidates[0], matchedBy: 'title_duration', requests };
  }
  if (candidates.length > 1) {
    return { releaseMbid: null, reason: 'ambiguous', candidates, requests };
  }
  return {
    releaseMbid: null,
    reason: barcode ? 'no_barcode_match' : 'not_found',
    candidates: [],
    requests,
  };
}

export type PositionedTrack = { discNumber: number; trackNumber: number; durationMs: number };
export type PositionedReleaseTrack = { medium: number; position: number; length: number | null };

// Asked per album, not per track: either every position is trustworthy or none is; per-track
// answers anchor in patches.
export function tracklistAligns(
  tracks: PositionedTrack[],
  releaseTracks: PositionedReleaseTrack[],
  toleranceMs = POSITION_TOLERANCE_MS,
): boolean {
  if (tracks.length === 0) return false;

  // A hybrid SACD release repeats the album on three mediums, so try a single matching medium.
  if (tracks.length !== releaseTracks.length) {
    const mediums = new Set(releaseTracks.map((track) => track.medium));
    if (mediums.size < 2) return false;
    return [...mediums].some((medium) => {
      const onlyThis = releaseTracks.filter((track) => track.medium === medium);
      if (onlyThis.length !== tracks.length) return false;
      // Compare on position alone: the album's disc numbering is its own.
      return alignsByPosition(
        tracks.map((track, index) => ({ ...track, discNumber: 1, trackNumber: index + 1 })),
        onlyThis.map((track, index) => ({ ...track, medium: 1, position: index + 1 })),
        toleranceMs,
      );
    });
  }

  if (alignsByPosition(tracks, releaseTracks, toleranceMs)) return true;

  // Spotify flattens multi-disc releases into one run (9 + 12 becomes 21), so compare in order;
  // durations still have to agree, so a reordered tracklist fails this too.
  return alignsInOrder(tracks, releaseTracks, toleranceMs);
}

function alignsInOrder(
  tracks: PositionedTrack[],
  releaseTracks: PositionedReleaseTrack[],
  toleranceMs: number,
): boolean {
  const ours = [...tracks].sort(
    (a, b) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber,
  );
  const theirs = [...releaseTracks].sort((a, b) => a.medium - b.medium || a.position - b.position);

  for (let i = 0; i < ours.length; i++) {
    const length = theirs[i]?.length;
    if (length == null) continue;
    if (Math.abs(length - ours[i].durationMs) > toleranceMs) return false;
  }
  return true;
}

function alignsByPosition(
  tracks: PositionedTrack[],
  releaseTracks: PositionedReleaseTrack[],
  toleranceMs: number,
): boolean {
  const byPosition = new Map(
    releaseTracks.map((track) => [`${track.medium}:${track.position}`, track]),
  );

  for (const track of tracks) {
    const counterpart = byPosition.get(`${track.discNumber}:${track.trackNumber}`);
    if (!counterpart) return false;
    if (counterpart.length == null) continue;
    if (Math.abs(counterpart.length - track.durationMs) > toleranceMs) return false;
  }

  return true;
}

/** Three seconds, not fifteen: a lone track has no tracklist standing behind it. */
export const LONE_TRACK_TOLERANCE_MS = 3_000;

// For a liked track from a box set: no tracklist corroborates the position, so an untimed release
// track is not enough.
export function loneTrackFits(
  track: PositionedTrack,
  releaseTrack: PositionedReleaseTrack | undefined,
  toleranceMs = LONE_TRACK_TOLERANCE_MS,
): boolean {
  if (!releaseTrack) return false;
  if (releaseTrack.length == null) return false;
  return Math.abs(releaseTrack.length - track.durationMs) <= toleranceMs;
}

export type TracklistDiagnosis =
  /** Same recordings, different order. Somebody's tracklist is wrong. */
  | { kind: 'reordered'; matched: number }
  /** The release has a different number of tracks, and no single medium fits. */
  | { kind: 'different-length'; ours: number; theirs: number }
  /** Same length, but the durations do not correspond in any order. */
  | { kind: 'different-recordings'; matched: number }
  | { kind: 'aligned' };

// Reordering is detected by pairing durations as a set; one release here lists its tracks rotated
// by one.
export function diagnoseTracklist(
  tracks: PositionedTrack[],
  releaseTracks: PositionedReleaseTrack[],
  toleranceMs = POSITION_TOLERANCE_MS,
): TracklistDiagnosis {
  if (tracklistAligns(tracks, releaseTracks, toleranceMs)) return { kind: 'aligned' };

  if (tracks.length !== releaseTracks.length) {
    return { kind: 'different-length', ours: tracks.length, theirs: releaseTracks.length };
  }

  const unused = releaseTracks.filter((track) => track.length != null);
  const taken = new Set<number>();
  let matched = 0;
  for (const track of tracks) {
    const index = unused.findIndex(
      (candidate, i) =>
        !taken.has(i) && Math.abs(candidate.length! - track.durationMs) <= toleranceMs,
    );
    if (index !== -1) {
      taken.add(index);
      matched++;
    }
  }

  // Nearly all pairing off means the same recordings reordered; only some means different
  // performances.
  return matched >= Math.ceil(tracks.length * 0.8)
    ? { kind: 'reordered', matched }
    : { kind: 'different-recordings', matched };
}
