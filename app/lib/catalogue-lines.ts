import {
  normalizeCatalogNumber,
  normalizeCatalogSystem,
  normalizeMetadataText,
} from './classical-normalization';
import type { CatalogLine, CatalogWork } from './library-types';

// MusicBrainz files every arrangement, version and loose movement as a work of its own, most with
// no catalogue number but the one in the title. So a composer's list has "Cello Suite no. 1, BWV
// 1007" many times over. Here each number is one line, and the rest sit under it.

export type LineReference = {
  system: string;
  number: string;
  normalizedSystem: string;
  normalizedNumber: string;
};

export type LineInput = { work: CatalogWork; references: LineReference[] };

// A system must be stated in at least this share of the titles that carry it to organise the list;
// below that it is someone else's catalogue (Liszt's S. numbers on Beethoven).
const MAIN_SYSTEM_SHARE = 0.02;

// Köchel's editions are filed as K. and KV, and his appendix as a bare "Anh.".
function inFamily(reference: LineReference): LineReference {
  if (reference.normalizedSystem === 'kv') return { ...reference, normalizedSystem: 'k' };
  return reference;
}

function appendixOfKochel(reference: LineReference): LineReference {
  return reference.normalizedSystem === 'anh'
    ? {
        system: 'K.',
        normalizedSystem: 'k',
        number: `Anh. ${reference.number}`,
        normalizedNumber: `anh${reference.normalizedNumber}`,
      }
    : reference;
}

/** Whether the title gives a number in this catalogue ("Kantate, BWV 68" does for BWV, not BC). */
export function titleStatesSystem(title: string | null, normalizedSystem: string): boolean {
  const system = normalizeMetadataText(normalizedSystem);
  if (!system) return false;
  return new RegExp(`(?:^| )${system} ?(?=[0-9ivx]|anh)`).test(normalizeMetadataText(title));
}

/** How many of the references give the same number: editions of a catalogue renumber works. */
export function agreement(
  reference: { normalizedNumber: string },
  all: { normalizedNumber: string }[],
): number {
  return all.filter((other) => other.normalizedNumber === reference.normalizedNumber).length;
}

const SPELLINGS: Record<string, string> = { k: 'KV?', op: 'op(?:us)?' };

type Mention = { number: string; end: number };

// Every number the title gives in this catalogue; "K. 300h/330" gives the whole, then each half.
function mentionsIn(title: string, normalizedSystem: string): Mention[] {
  if (!/^\p{L}+$/u.test(normalizedSystem)) return [];
  const spelling = SPELLINGS[normalizedSystem] ?? normalizedSystem;
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${spelling}\\.?\\s*((?:Anh\\.?\\s*)?(?:[IVX]+[a-z]*:)?[\\p{L}]{0,3}\\d[\\p{L}\\d]*(?:[./:][\\p{L}\\d]+)*)`,
    'giu',
  );
  return [...title.matchAll(pattern)].flatMap((match) => {
    const end = match.index + match[0].length;
    const halves = match[1].split('/');
    return [match[1], ...(halves.length > 1 ? halves : [])].map((number) => ({ number, end }));
  });
}

// Telemann's keys are in the letter's case: TWV 55:A1 is in A major, 55:a1 in A minor.
function keyOf(system: string, number: string): string {
  const cased = /^\d+:\p{L}/u.test(number.trim());
  return `${system} ${cased ? number.replace(/\s+/g, '') : normalizeCatalogNumber(number)}`;
}

const NUMBERED_WITHIN = new Set(['op', 'woo']);

// "op. 18 no. 1" is a work of its own within op. 18; "op. 118: No. 2" is a piece of it.
function withinOpus(title: string, end: number): string | null {
  return /^,?\s*(?:no|nr|n°)\.?\s*(\d+)/iu.exec(title.slice(end))?.[1] ?? null;
}

// The number the title gives, when none it is filed under has a figure in common: MacDowell's
// "Piano Concerto no. 1, op. 15" is filed as op. 35, and the title is nearly always the right one.
function mistyped(title: string, system: string, filed: LineReference[]): string | null {
  const figures = (number: string) => (number.match(/\d+/g) ?? []).map(Number);
  const known = new Set(filed.flatMap((reference) => figures(reference.number)));
  const mentions = mentionsIn(title, system);
  return mentions.some((mention) => figures(mention.number).some((figure) => known.has(figure)))
    ? null
    : (mentions[0]?.number ?? null);
}

type Placed = { system: string; number: string; key: string; filed: boolean };

export function catalogueLines(inputs: LineInput[]): CatalogLine[] {
  const kochel = inputs.filter(({ references }) =>
    references.some((reference) => reference.normalizedSystem === 'kv'),
  ).length;
  const isMozart = kochel > inputs.length * MAIN_SYSTEM_SHARE;
  const entries = inputs.map(({ work, references }) => ({
    work,
    references: references.map((reference) =>
      inFamily(isMozart ? appendixOfKochel(reference) : reference),
    ),
  }));

  const spellings = new Map<string, Map<string, number>>();
  const stated = new Map<string, number>();
  for (const { work, references } of entries) {
    for (const system of new Set(references.map((reference) => reference.normalizedSystem))) {
      if (titleStatesSystem(work.title, system)) stated.set(system, (stated.get(system) ?? 0) + 1);
    }
    for (const { system, normalizedSystem } of references) {
      const seen = spellings.get(normalizedSystem) ?? new Map<string, number>();
      spellings.set(normalizedSystem, seen.set(system, (seen.get(system) ?? 0) + 1));
    }
  }
  const mainSystems = [...stated]
    .filter(([, count]) => count >= Math.max(2, entries.length * MAIN_SYSTEM_SHARE))
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([system]) => system);
  // Works without an opus number follow those with one, however many there are.
  const [opus, without] = [mainSystems.indexOf('op'), mainSystems.indexOf('woo')];
  if (opus > without && without !== -1) {
    mainSystems.splice(without, 0, ...mainSystems.splice(opus, 1));
  }
  const labelOf = (system: string) =>
    [...(spellings.get(system) ?? [])].sort((left, right) => right[1] - left[1])[0]?.[0] ?? system;

  // The works filed under a number first, so a title that names it by an older number finds it.
  const placed = new Map<string, Placed>();
  const lineOfNumber = new Map<string, Placed>();
  const placeAt = (system: string, number: string, title: string, filed: boolean): Placed => {
    const mention = NUMBERED_WITHIN.has(system)
      ? mentionsIn(title, system).find(
          (each) => normalizeCatalogNumber(each.number) === normalizeCatalogNumber(number),
        )
      : undefined;
    const within = mention ? withinOpus(title, mention.end) : null;
    const full = within ? `${number} no. ${within}` : number;
    return { system, number: full, key: keyOf(system, full), filed };
  };
  for (const { work, references } of entries) {
    // A Chopin étude filed only under B. 42 but titled "op. 10 no. 10" goes by its opus.
    const system = mainSystems.find(
      (each) =>
        references.some((reference) => reference.normalizedSystem === each) ||
        mentionsIn(work.title ?? '', each).length > 0,
    );
    if (!system || !references.some((reference) => reference.normalizedSystem === system)) continue;
    const own = references.filter((reference) => reference.normalizedSystem === system);
    const best = own.reduce((left, right) =>
      agreement(right, own) > agreement(left, own) ? right : left,
    );
    const title = work.title ?? '';
    const line = placeAt(system, mistyped(title, system, own) ?? best.number, title, true);
    placed.set(work.id, line);
    lineOfNumber.set(line.key, line);
  }
  for (const { work, references } of entries) {
    const line = placed.get(work.id);
    if (!line) continue;
    for (const reference of references) {
      const alias = keyOf(reference.normalizedSystem, reference.number);
      if (!lineOfNumber.has(alias)) lineOfNumber.set(alias, line);
    }
  }
  for (const { work } of entries) {
    if (placed.has(work.id) || !work.title) continue;
    const line = lineNamedIn(work.title);
    if (line) placed.set(work.id, { ...line, filed: false });
  }

  function lineNamedIn(title: string): Placed | null {
    for (const system of mainSystems) {
      const mentions = mentionsIn(title, system).map(({ number }) =>
        placeAt(system, number, title, false),
      );
      // BWV 1060R and BWV 1019a are versions of 1060 and 1019 when no line has the longer number.
      const known =
        mentions.find((mention) => lineOfNumber.has(mention.key)) ??
        mentions
          .map((mention) => ({
            ...mention,
            key: mention.key.replace(/(\d)(?:\p{L}|\.\d+)$/u, '$1'),
          }))
          .find((mention) => lineOfNumber.has(mention.key));
      if (known) return lineOfNumber.get(known.key)!;
      if (mentions.length > 0) {
        lineOfNumber.set(mentions[0].key, mentions[0]);
        return mentions[0];
      }
    }
    return null;
  }

  const works = new Map<string, { line: Placed | null; members: CatalogWork[] }>();
  for (const { work } of entries) {
    const line = placed.get(work.id) ?? null;
    const key = line?.key ?? work.id;
    const group = works.get(key) ?? { line, members: [] };
    group.members.push(work);
    works.set(key, group);
  }

  // The work the number belongs to leads: filed under it, whole, then the most recorded.
  const isPart = (work: CatalogWork) => (work.title ?? '').includes(': ');
  const byLead = (left: CatalogWork, right: CatalogWork) =>
    Number(placed.get(right.id)?.filed ?? false) - Number(placed.get(left.id)?.filed ?? false) ||
    Number(isPart(left)) - Number(isPart(right)) ||
    right.recordingCount - left.recordingCount ||
    right.movementCount - left.movementCount ||
    (left.title ?? '').localeCompare(right.title ?? '', 'en', { numeric: true });

  return [...works.values()]
    .map(({ line, members }): CatalogLine => {
      const [work, ...others] = members.sort(byLead);
      return {
        system: line ? labelOf(line.system) : null,
        number: line?.number ?? null,
        work,
        others,
      };
    })
    .sort((left, right) => {
      const rank = (line: CatalogLine) =>
        line.system === null
          ? mainSystems.length
          : mainSystems.indexOf(normalizedFamily(line.system));
      return (
        rank(left) - rank(right) ||
        compareNumbers(left.number ?? '', right.number ?? '') ||
        (left.work.title ?? '').localeCompare(right.work.title ?? '', 'en', { numeric: true })
      );
    });
}

function normalizedFamily(system: string): string {
  const normalized = normalizeCatalogSystem(system);
  return normalized === 'kv' ? 'k' : normalized;
}

// Plain numbers in order, appendix numbers (Anh. 113, deest) after them; Hoboken's groups by their
// roman numeral.
function compareNumbers(left: string, right: string): number {
  const [leftGroup, rightGroup] = [leadingNumber(left), leadingNumber(right)];
  if (leftGroup !== rightGroup) return leftGroup < rightGroup ? -1 : 1;
  return left.localeCompare(right, 'en', { numeric: true });
}

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };

/** 1007 for "1007a", 16 for Hoboken's "XVI:52", Infinity for "Anh. 113". */
export function leadingNumber(number: string): number {
  const digits = /^\d+/.exec(number);
  if (digits) return Number(digits[0]);
  const roman = /^([IVXLC]+)[a-z]*:/.exec(number)?.[1];
  if (!roman) return Infinity;
  return [...roman].reduce((total, letter, index) => {
    const value = ROMAN[letter];
    return total + (value < (ROMAN[roman[index + 1]] ?? 0) ? -value : value);
  }, 0);
}
