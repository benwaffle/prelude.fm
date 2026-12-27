'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import type { CatalogComposer } from '@/lib/library-types';
import { useServerQuery } from '@/lib/use-server-query';
import { useLibrary } from '@/lib/library-context';
import { useNavSearch } from '../AppShell';
import { LoadFailure } from '../LoadFailure';
import { readComposers } from './catalog-api';
import { catalogHref } from './catalog-url';

const THIS_YEAR = new Date().getFullYear();
// With no death year on record, someone born this recently may well be alive, so their bar runs
// to today, open-ended. Anyone older gets a birth mark only: we don't know when they died.
const MAY_BE_LIVING_YEARS = 105;

type Dated = CatalogComposer & { born: number };

// A single axis from Hildegard to today leaves each screen mostly empty, so each stretch of births
// gets its own, fitted to the lives in it.
const STRETCHES: [from: number, to: number, title: string, short: string][] = [
  [-Infinity, 1500, 'Born before 1500', 'Before 1500'],
  [1500, 1600, 'Born 1500–1599', '1500s'],
  [1600, 1700, 'Born 1600–1699', '1600s'],
  [1700, 1800, 'Born 1700–1799', '1700s'],
  [1800, 1900, 'Born 1800–1899', '1800s'],
  [1900, Infinity, 'Born 1900 or later', '1900s on'],
];

const COLUMNS =
  'grid grid-cols-[290px_minmax(0,1fr)] gap-4 max-[900px]:grid-cols-[38%_minmax(0,1fr)] max-[900px]:gap-3';

const openEnded = (c: Dated) => c.died === null && THIS_YEAR - c.born <= MAY_BE_LIVING_YEARS;
const endOf = (c: Dated) => c.died ?? (openEnded(c) ? THIS_YEAR : c.born);

/** Every listed composer's life, oldest first. */
export function ComposerTimeline() {
  const { query } = useNavSearch();
  const { works } = useLibrary();
  const inLibrary = useMemo(() => new Set(works.map((w) => w.composerId)), [works]);
  const composers = useServerQuery(readComposers, []);
  const all = useMemo(
    () => (composers.status === 'ready' ? composers.data.composers : []),
    [composers],
  );

  const q = query.trim().toLowerCase();
  const matches = (c: CatalogComposer) => !q || c.name.toLowerCase().includes(q);
  const dated = all
    .filter((c): c is Dated => c.born !== null)
    .sort((a, b) => a.born - b.born || endOf(a) - endOf(b));
  const undated = all.filter((c) => c.born === null && matches(c));
  const shown = dated.filter(matches);

  return (
    <div className="relative z-[1] min-h-screen px-7 pb-[calc(var(--player-h)+24px)] max-[900px]:px-4">
      <div className="z-[3] flex flex-wrap items-baseline gap-x-4 gap-y-2 bg-paper pt-4 pb-2 min-[901px]:sticky min-[901px]:top-[66px]">
        <Link
          href={catalogHref(null)}
          className="inline-flex items-center gap-[6px] font-meta text-[10px] tracking-[0.14em] text-muted uppercase no-underline hover:text-ink"
        >
          <span className="text-[13px] tracking-normal">←</span> Composers
        </Link>
        <h1 className="m-0 font-display text-[22px] font-medium italic">Composers through time</h1>
        {works.length > 0 && (
          <span className="inline-flex items-center gap-[6px] font-meta text-[10px] text-muted">
            <span className="h-[8px] w-5 rounded-[2px] bg-accent" /> in your library
          </span>
        )}
        {composers.status === 'ready' && (
          <nav className="no-bar ml-auto flex gap-3 overflow-x-auto font-meta text-[10px] tracking-[0.08em] whitespace-nowrap text-muted max-[900px]:ml-0 max-[900px]:w-full">
            {STRETCHES.map(([, , title, short]) => (
              <a key={title} href={`#${short}`} className="no-underline hover:text-ink">
                {short}
              </a>
            ))}
          </nav>
        )}
      </div>

      {composers.status === 'error' && (
        <LoadFailure what="the composers" error={composers.message} onRetry={composers.retry} />
      )}
      {composers.status === 'loading' && (
        <p className="font-display text-[15px] text-muted italic">Loading composers…</p>
      )}

      {composers.status === 'ready' && (
        <>
          {STRETCHES.map(([from, to, title, short]) => (
            <Stretch
              key={title}
              id={short}
              inLibrary={inLibrary}
              title={title}
              // The axis spans everyone in the stretch, not just the search, so bars don't jump
              // while typing.
              everyone={dated.filter((c) => c.born >= from && c.born < to)}
              shown={shown.filter((c) => c.born >= from && c.born < to)}
            />
          ))}
          {shown.length === 0 && (
            <p className="py-6 font-display text-[15px] text-muted italic">
              No composer with a birth year matches that search.
            </p>
          )}

          {undated.length > 0 && (
            <div className="mt-8 border-t border-rule pt-3">
              <p className="m-0 mb-2 font-meta text-[10px] tracking-[0.04em] text-muted">
                {undated.length} with no birth year on record, so not placed on the timeline:
              </p>
              <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0">
                {undated.map((c) => (
                  <li key={c.id} className="font-display text-[15px]">
                    <Link href={catalogHref(c.id)} className="text-ink">
                      {c.name}
                    </Link>
                    {c.died !== null && (
                      <span className="ml-1 font-meta text-[9.5px] text-muted">d. {c.died}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Stretch({
  id,
  inLibrary,
  title,
  everyone,
  shown,
}: {
  id: string;
  inLibrary: Set<string | null>;
  title: string;
  everyone: Dated[];
  shown: Dated[];
}) {
  if (shown.length === 0) return null;
  const start = Math.floor(Math.min(...everyone.map((c) => c.born)) / 25) * 25;
  const end = Math.ceil(Math.max(...everyone.map(endOf)) / 25) * 25;
  const at = (year: number) => ((year - start) / (end - start)) * 100;
  const step = end - start > 250 ? 100 : 50;
  const ticks: number[] = [];
  for (let year = Math.ceil(start / step) * step; year <= end; year += step) ticks.push(year);

  return (
    <section
      id={id}
      className="mt-6 scroll-mt-[112px] max-[900px]:scroll-mt-[58px] first:mt-2 [&>a:first-of-type]:mt-[6px]"
    >
      <div
        className={`${COLUMNS} sticky top-[114px] z-[2] items-end border-b border-rule bg-paper pt-2 pb-1 max-[900px]:top-[58px]`}
      >
        <h2 className="m-0 font-display text-[17px] font-medium">
          <span className="max-[900px]:hidden">{title}</span>
          <span className="min-[901px]:hidden">{id}</span>
          <span className="ml-2 font-meta text-[9.5px] tracking-[0.12em] text-muted uppercase">
            {shown.length}
          </span>
        </h2>
        <div className="relative mr-5 h-4">
          {ticks.map((year) => (
            <span
              key={year}
              className="absolute bottom-0 -translate-x-1/2 font-meta text-[9.5px] text-muted tabular-nums"
              style={{ left: `${at(year)}%` }}
            >
              {year}
            </span>
          ))}
        </div>
      </div>
      {shown.map((c) => (
        <LifeRow key={c.id} composer={c} mine={inLibrary.has(c.id)} at={at} ticks={ticks} />
      ))}
    </section>
  );
}

function LifeRow({
  composer: c,
  mine,
  at,
  ticks,
}: {
  composer: Dated;
  /** A composer the listener has liked something by. */
  mine: boolean;
  at: (year: number) => number;
  ticks: number[];
}) {
  const open = openEnded(c);
  const left = at(c.born);
  const years = c.died !== null ? `${c.born}–${c.died}` : `b. ${c.born}`;

  return (
    <Link
      href={catalogHref(c.id)}
      title={
        c.died !== null ? `${c.name} · ${years}` : `${c.name} · ${years}, no death year on record`
      }
      className={`${COLUMNS} group h-[26px] items-center max-[900px]:h-[40px] text-ink no-underline hover:bg-paper-2`}
    >
      <span className="flex min-w-0 items-baseline gap-2 max-[900px]:flex-col max-[900px]:gap-[3px]">
        <span
          className={`max-w-full min-w-0 truncate font-display text-[15px] leading-none max-[900px]:text-[13.5px] ${mine ? 'font-bold' : ''}`}
        >
          {c.name}
        </span>
        <span className="shrink-0 font-meta text-[9.5px] text-muted tabular-nums">{years}</span>
      </span>
      <span className="relative mr-5 h-full">
        {ticks.map((year) => (
          <span
            key={year}
            aria-hidden
            className="absolute inset-y-0 w-px bg-rule/40"
            style={{ left: `${at(year)}%` }}
          />
        ))}
        {c.died === null && !open ? (
          // No death year, and born too long ago to be living: a birth mark, not a guessed life.
          <span
            className="absolute top-1/2 h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent bg-paper"
            style={{ left: `${left}%` }}
          />
        ) : (
          <span
            className={`absolute top-1/2 h-[10px] min-w-[3px] -translate-y-1/2 rounded-[2px] group-hover:bg-accent ${mine ? 'bg-accent' : 'bg-rule'} ${
              open
                ? 'rounded-r-none [mask-image:linear-gradient(to_right,black_75%,transparent)]'
                : ''
            }`}
            style={{ left: `${left}%`, width: `${at(endOf(c)) - left}%` }}
          />
        )}
      </span>
    </Link>
  );
}
