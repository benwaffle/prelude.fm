// An allowlist of roles, not a denylist: the cache holds roles like `balance` and `instrument
// technician`, and a denylist would promote the next unfamiliar one into the credit line.

export type StoredCredit = {
  artistMbid: string;
  name: string;
  role: string;
  /** '' when the role carries no instrument. */
  instrument: string;
};

export type PerformingCredits = {
  soloists: { name: string; instrument: string | null }[];
  conductors: string[];
  ensembles: string[];
  performers: string[];
  /** Kept, but not the credit line. */
  production: { name: string; role: string }[];
};

const SOLOIST_ROLES = new Set(['instrument', 'vocal']);
const ENSEMBLE_ROLES = new Set(['performing orchestra', 'orchestra', 'performing chorus', 'choir']);

// MusicBrainz credits a choir as `vocal` + `choir vocals`; read as a soloist it would push out the
// real soloist.
const CHORAL_INSTRUMENT = /\bchoir\b|\bchorus\b/i;
const CONDUCTOR_ROLES = new Set(['conductor', 'chorus master']);
const PERFORMER_ROLES = new Set(['performer']);

/** The roles that can reach the credit line; the dump import stores no others. */
export const isPerformingRole = (role: string) =>
  [SOLOIST_ROLES, ENSEMBLE_ROLES, CONDUCTOR_ROLES, PERFORMER_ROLES].some((roles) =>
    roles.has(role),
  );

// Order is MusicBrainz's (principal first, usually). Duplicates collapse by artist: a soloist who
// also directs.
export function performingCredits(credits: StoredCredit[]): PerformingCredits {
  const result: PerformingCredits = {
    soloists: [],
    conductors: [],
    ensembles: [],
    performers: [],
    production: [],
  };

  const seen = { soloists: new Set<string>(), conductors: new Set<string>() };
  const ensembles = new Set<string>();
  const performers = new Set<string>();

  for (const credit of credits) {
    const isChoir = SOLOIST_ROLES.has(credit.role) && CHORAL_INSTRUMENT.test(credit.instrument);

    if (isChoir) {
      if (ensembles.has(credit.artistMbid)) continue;
      ensembles.add(credit.artistMbid);
      result.ensembles.push(credit.name);
    } else if (SOLOIST_ROLES.has(credit.role)) {
      if (seen.soloists.has(credit.artistMbid)) continue;
      seen.soloists.add(credit.artistMbid);
      result.soloists.push({ name: credit.name, instrument: credit.instrument || null });
    } else if (CONDUCTOR_ROLES.has(credit.role)) {
      if (seen.conductors.has(credit.artistMbid)) continue;
      seen.conductors.add(credit.artistMbid);
      result.conductors.push(credit.name);
    } else if (ENSEMBLE_ROLES.has(credit.role)) {
      if (ensembles.has(credit.artistMbid)) continue;
      ensembles.add(credit.artistMbid);
      result.ensembles.push(credit.name);
    } else if (PERFORMER_ROLES.has(credit.role)) {
      if (performers.has(credit.artistMbid)) continue;
      performers.add(credit.artistMbid);
      result.performers.push(credit.name);
    } else {
      result.production.push({ name: credit.name, role: credit.role });
    }
  }

  return result;
}

/**
 * A card's credits: whoever is on at least half of its tracks, the fullest first. The first track alone would
 * put whoever sings an opera's opening number above its leads.
 */
export function creditsOfMost(tracks: StoredCredit[][]): StoredCredit[] {
  const credited = tracks.filter((credits) => hasPerformingCredits(performingCredits(credits)));
  const heldBy = (artistMbid: string) =>
    credited.filter((credits) => credits.some((credit) => credit.artistMbid === artistMbid)).length;
  const shares = new Map<string, number>();
  const seen = new Set<string>();
  const all = credited.flat().filter((credit) => {
    const key = [credit.artistMbid, credit.role, credit.instrument].join(' ');
    if (!shares.has(credit.artistMbid)) shares.set(credit.artistMbid, heldBy(credit.artistMbid));
    return !seen.has(key) && seen.add(key);
  });
  const shareOf = (credit: StoredCredit) => shares.get(credit.artistMbid)!;
  const most = all
    .filter((credit) => shareOf(credit) * 2 >= credited.length)
    .sort((a, b) => shareOf(b) - shareOf(a));
  if (!hasPerformingCredits(performingCredits(most))) return credited[0] ?? [];
  // A singer on half an opera does not stand above the conductor of all of it.
  const throughout = most.filter(
    (credit) =>
      !SOLOIST_ROLES.has(credit.role) ||
      CHORAL_INSTRUMENT.test(credit.instrument) ||
      shareOf(credit) >= shareOf(most[0]) * 0.9,
  );
  return hasPerformingCredits(performingCredits(throughout)) ? throughout : most;
}

/** A choral album can credit fifteen people; the line has room for a few. */
const MAX_NAMED = 4;

/**
 * Spotify's credits where MusicBrainz has none: everyone on at least half of the card's tracks.
 * Spotify gives no roles, so they are listed together rather than one being called the soloist.
 */
export function providerCreditLine(
  tracks: { spotifyArtistId: string; name: string }[][],
  isComposer: (artist: { spotifyArtistId: string; name: string }) => boolean,
): string | null {
  const shares = new Map<string, number>();
  for (const artist of tracks.flat()) {
    if (isComposer(artist)) continue;
    shares.set(artist.name, (shares.get(artist.name) ?? 0) + 1);
  }
  const names = [...shares]
    .filter(([, share]) => share * 2 >= tracks.length)
    .sort(([, left], [, right]) => right - left)
    .map(([name]) => name);
  if (names.length === 0) return null;
  return names.length <= MAX_NAMED
    ? names.join(', ')
    : `${names.slice(0, MAX_NAMED - 1).join(', ')} and ${names.length - MAX_NAMED + 1} more`;
}

export function hasPerformingCredits(credits: PerformingCredits): boolean {
  return (
    credits.soloists.length > 0 ||
    credits.conductors.length > 0 ||
    credits.ensembles.length > 0 ||
    credits.performers.length > 0
  );
}

// Where MusicBrainz says nothing, both slots are null and the card says so rather than inventing a
// performer.
export function creditLine(credits: PerformingCredits): {
  performer: string | null;
  ensemble: string | null;
} {
  const performer =
    credits.soloists[0]?.name ??
    credits.conductors[0] ??
    credits.performers[0] ??
    credits.ensembles[0] ??
    null;

  const ensemble =
    credits.ensembles.find((name) => name !== performer) ??
    credits.conductors.find((name) => name !== performer) ??
    credits.soloists.map((soloist) => soloist.name).find((name) => name !== performer) ??
    null;

  return { performer, ensemble };
}
