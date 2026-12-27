import { normalizeCatalogSystem } from './classical-normalization';
import { leadingNumber } from './catalogue-lines';
import type { CatalogLine } from './library-types';

export type CatalogueSection = {
  key: string;
  /** Null when the chapter has no name of its own, only its numbers. */
  name: string | null;
  /** "BWV 525–771". */
  range: string | null;
  lines: CatalogLine[];
};

// First number of each chapter, for catalogues numbered by kind of music.
const CHAPTERS: Record<string, [from: number, name: string][]> = {
  bwv: [
    [1, 'Cantatas'],
    [225, 'Motets'],
    [232, 'Masses and Magnificat'],
    [244, 'Passions and oratorios'],
    [250, 'Four-part chorales'],
    [439, 'Songs and arias'],
    [525, 'Organ'],
    [772, 'Keyboard'],
    [995, 'Lute'],
    [1001, 'Chamber music'],
    [1041, 'Concertos'],
    [1066, 'Orchestral suites'],
    [1072, 'Canons'],
    [1079, 'Musical Offering, Art of Fugue'],
    [1081, 'Later additions'],
  ],
  hwv: [
    [1, 'Operas'],
    [43, 'Oratorios, odes and theatre music'],
    [77, 'Cantatas'],
    [178, 'Duets and trios'],
    [202, 'Songs and arias'],
    [229, 'Church music'],
    [287, 'Concertos'],
    [336, 'Other orchestral music'],
    [357, 'Chamber music'],
    [426, 'Keyboard'],
  ],
  rv: [
    [1, 'Sonatas'],
    [87, 'Chamber concertos'],
    [109, 'Concertos and sinfonias for strings'],
    [170, 'Violin concertos'],
    [392, 'Viola d’amore concertos'],
    [398, 'Cello concertos'],
    [425, 'Mandolin and wind concertos'],
    [505, 'Concertos for several soloists'],
    [586, 'Sacred music'],
    [649, 'Cantatas and serenatas'],
    [695, 'Operas'],
    [741, 'Later additions'],
  ],
};

// Catalogues numbered "group:number".
const GROUPS: Record<string, Record<string, string>> = {
  hob: {
    I: 'Symphonies',
    Ia: 'Overtures',
    II: 'Divertimentos in four or more parts',
    III: 'String quartets',
    IV: 'Divertimentos in three parts',
    V: 'String trios',
    VI: 'String duos',
    VIIa: 'Violin concertos',
    VIIb: 'Cello concertos',
    VIId: 'Horn concertos',
    VIIe: 'Trumpet concerto',
    VIIh: 'Lira concertos',
    VIII: 'Marches',
    IX: 'Dances',
    X: 'Works with baryton',
    XI: 'Baryton trios',
    XII: 'Baryton duos',
    XIII: 'Baryton concertos',
    XIV: 'Divertimentos with keyboard',
    XV: 'Piano trios',
    XVI: 'Piano sonatas',
    XVII: 'Piano pieces',
    XVIII: 'Keyboard concertos',
    XIX: 'Musical clock',
    XX: 'Seven Last Words',
    XXI: 'Oratorios',
    XXII: 'Masses',
    XXIII: 'Other sacred music',
    XXIIIa: 'Other sacred music',
    XXIIIb: 'Other sacred music',
    XXIIIc: 'Other sacred music',
    XXIVa: 'Cantatas and choruses',
    XXIVb: 'Arias',
    XXVb: 'Songs for three voices',
    XXVc: 'Songs for four voices',
    XXVIa: 'Songs',
    XXVIb: 'Cantatas for one voice',
    XXVII: 'Canons',
    XXVIII: 'Operas',
    XXIXa: 'Marionette operas',
    XXIXb: 'Singspiels',
    XXX: 'Incidental music',
    XXXIa: 'Scottish songs',
    XXXIb: 'Welsh songs',
  },
  twv: {
    '1': 'Church cantatas',
    '5': 'Passions',
    '8': 'Motets',
    '9': 'Masses',
    '20': 'Secular cantatas',
    '21': 'Operas',
    '30': 'Keyboard fugues',
    '31': 'Chorale preludes',
    '33': 'Keyboard fantasias',
    '34': 'Minuets',
    '41': 'Solo sonatas with continuo',
    '42': 'Trio sonatas',
    '43': 'Quartets',
    '51': 'Concertos for one soloist',
    '52': 'Concertos for two soloists',
    '53': 'Concertos for three soloists',
    '54': 'Concertos for four or more soloists',
    '55': 'Orchestral suites',
  },
};

const STEPS = [10, 20, 25, 50, 100];
const MOST_SECTIONS = 20;

/** The lines by catalogue number; those with none follow, by form. */
export function sectionsByNumber(lines: CatalogLine[]): CatalogueSection[] {
  const bySystem = Map.groupBy(lines, (line) => line.system);
  const unnumbered = bySystem.get(null) ?? [];
  bySystem.delete(null);
  return [
    ...[...bySystem].flatMap(([system, numbered]) => sectionsOfSystem(system!, numbered)),
    ...sectionsByForm(unnumbered).map((section) => ({
      ...section,
      key: `unnumbered ${section.key}`,
      range: 'no number',
    })),
  ];
}

function sectionsOfSystem(system: string, lines: CatalogLine[]): CatalogueSection[] {
  const normalized = normalizeCatalogSystem(system);
  const chapters = CHAPTERS[normalized];
  const highest = lines.reduce((most, line) => {
    const number = leadingNumber(line.number ?? '');
    return number === Infinity ? most : Math.max(most, number);
  }, 0);
  const step = STEPS.find((size) => highest / size <= MOST_SECTIONS) ?? 100;

  const sectionOf = (line: CatalogLine): { key: string; name: string | null; range: string } => {
    const number = line.number ?? '';
    const group = /^(\w+):/.exec(number)?.[1];
    if (group) {
      const name = GROUPS[normalized]?.[group.replace(/^0+/, '')] ?? null;
      return { key: group, name, range: `${system} ${group}` };
    }
    const value = leadingNumber(number);
    if (value === Infinity) return { key: 'appendix', name: 'Appendix', range: `${system} Anh.` };
    if (chapters) {
      const index = Math.max(
        0,
        chapters.findLastIndex(([from]) => value >= from),
      );
      const [from, name] = chapters[index];
      const next = chapters[index + 1]?.[0];
      return { key: `${from}`, name, range: `${system} ${from}${next ? `–${next - 1}` : '+'}` };
    }
    const from = Math.max(0, Math.ceil(value / step) - 1) * step + 1;
    return { key: `${from}`, name: null, range: `${system} ${from}–${from + step - 1}` };
  };

  const sections = new Map<string, CatalogueSection>();
  for (const line of lines) {
    const { key, name, range } = sectionOf(line);
    const section = sections.get(key) ?? { key: `${system} ${key}`, name, range, lines: [] };
    section.lines.push(line);
    sections.set(key, section);
  }
  return [...sections.values()];
}

/** Biggest forms first; the works whose form was never recorded stay, last, and say so. */
export function sectionsByForm(lines: CatalogLine[]): CatalogueSection[] {
  return [...Map.groupBy(lines, (line) => line.work.genre)]
    .sort(
      ([left, leftLines], [right, rightLines]) =>
        Number(left === null) - Number(right === null) ||
        rightLines.length - leftLines.length ||
        (left ?? '').localeCompare(right ?? ''),
    )
    .map(([genre, group]) => ({
      key: genre ?? '\u0000unrecorded',
      name: genre ?? 'Form not recorded',
      range: null,
      lines: group,
    }));
}
