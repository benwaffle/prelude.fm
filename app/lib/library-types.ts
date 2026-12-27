import type { Era, LibraryWork, Movement } from './prelude';

export interface RecordingSummary {
  recordingId: string;
  albumId: string;
  album: string;
  cover: string | null;
  year: number | null;
  performer: string | null;
  ensemble: string | null;
  /** Null when none of its tracks has a duration (or none is mapped). */
  duration: string | null;
  /** Null where nothing has aggregated it. */
  popularity: number | null;
  tint: string;
  unmatched: boolean;
}

export interface WorkSummary {
  workId: string;
  recordingId: string;
  /** Null where the reader has no title for the work, as on a library card. */
  title: string | null;
  nickname: string | null;
  catalog: string | null;
  year: number | null;
  cover: string | null;
  album: string | null;
  performer: string | null;
  ensemble: string | null;
  movementCount: number;
  /** Including ones this recording lacks. */
  partCount: number;
  unmatched: boolean;
  movements: Pick<Movement, 'roman' | 'name' | 'unnamed' | 'duration' | 'missing'>[];
  /** So the page can tell which works are already in the reader's library. */
  trackIds: string[];
}

export interface WorkDetail {
  work: LibraryWork;
  others: RecordingSummary[];
  /** Null when MusicBrainz links no IMSLP page to the work or a work it is part of. */
  imslpUrl: string | null;
}

export interface CatalogComposer {
  id: string;
  name: string;
  short: string;
  sort: string;
  era: Era | null;
  born: number | null;
  died: number | null;
  years: string;
  image: string | null;
  /** Playable works, as last counted; null when the composer has not been counted yet. */
  workCount: number | null;
  recordingCount: number | null;
}

export interface CatalogWork {
  id: string;
  /** Null when the MusicBrainz cache does not hold the work. */
  title: string | null;
  nickname: string | null;
  catalog: string | null;
  year: number | null;
  /** Null when `work.form` is unrecorded. */
  genre: string | null;
  movementCount: number;
  recordingCount: number;
  /**
   * Playable on Spotify; or MusicBrainz has recordings and none is matched to a Spotify track
   * ('unmatched'); or we have a track and don't count it as classical ('held_back'); or no
   * recording is known ('unrecorded').
   */
  /** A folk tune the composer arranged; absent from catalogues stored before this was read. */
  traditional?: boolean;
  availability: 'playable' | 'unmatched' | 'held_back' | 'unrecorded';
  /** MusicBrainz's note telling it from works of the same title: "for viola, Rowland-Jones". */
  note: string | null;
  /** False for a work of ours MusicBrainz lacks. */
  inMusicBrainz: boolean;
}

/** One catalogue number, or one work with none. */
export interface CatalogLine {
  /** "BWV"; null when neither the catalogue nor the title gives a number. */
  system: string | null;
  number: string | null;
  work: CatalogWork;
  /** Arrangements, versions and loose movements under the same number. */
  others: CatalogWork[];
}

export interface CatalogRecording extends RecordingSummary {
  /** Its playable tracks, so the page can count the reader's likes. */
  trackIds: string[];
}

/** A recording of an arrangement of the work, or of the work an arrangement was made from. */
export interface ArrangementRecording extends RecordingSummary {
  workId: string;
  /** "for viola, Rowland-Jones"; null when neither a note nor a title tells it apart. */
  version: string | null;
}

export interface CatalogWorkHeader {
  id: string;
  title: string;
  nickname: string | null;
  catalog: string | null;
  year: number | null;
  genre: string | null;
  /** Null where the reader does not know who wrote it. */
  composerName: string | null;
  movementCount: number;
}
