'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  CatalogComposer,
  CatalogLine,
  CatalogRecording,
  CatalogWork,
  CatalogWorkHeader,
} from '@/lib/library-types';
import type { WorkSearchHit } from '@/app/actions/catalog-mb';
import type { CatalogComposerList } from '@/lib/musicbrainz-composer-catalogue';
import { useLibrary } from '@/lib/library-context';
import { useServerQuery, type ServerQuery } from '@/lib/use-server-query';
import { useNavSearch } from '../AppShell';
import { sectionsByForm, sectionsByNumber } from '@/lib/catalogue-sections';
import { normalizeMetadataText } from '@/lib/classical-normalization';
import { creditedAs, initialsOf, playable, queueFrom } from '@/lib/prelude';
import { usePlayerActions } from '@/lib/spotify-player-context';
import { Icon } from '../Icon';
import { LoadFailure } from '../LoadFailure';
import { Arrangements } from '../work/Arrangements';
import { MovementList } from '../work/MovementList';
import { Badge, RecordingTile } from '../work/RecordingTile';
import { Missing } from '../work/WorkText';
import {
  readComposers,
  readComposerWorks,
  readWorkPage,
  readWorkRecordings,
  searchComposers,
  searchWorks,
} from './catalog-api';
import { catalogHref, parseCatalogUrl } from './catalog-url';

const SEARCH_DELAY_MS = 180;

const NO_LINES: CatalogLine[] = [];

// The composers pane opens on the chosen composer, not on A. A phone's page is left alone. One
// function, so React calls it when the row is chosen, not on every render.
const intoPane = (el: HTMLElement | null) => {
  const pane = el?.closest<HTMLElement>('.thin-bar');
  if (!el || !pane || !matchMedia('(min-width: 901px)').matches) return;
  // The pane alone: scrollIntoView would move the page too.
  const offset = el.getBoundingClientRect().top - pane.getBoundingClientRect().top;
  pane.scrollTop += offset - pane.clientHeight / 2;
};

// Jumps the composer list to a letter: the pane on a desktop, the page on a phone.
const toLetter = (from: HTMLElement, letter: string) => {
  const pane = from.closest<HTMLElement>('.thin-bar');
  const heading = pane?.querySelector<HTMLElement>(`[data-letter="${letter}"]`);
  if (!pane || !heading) return;
  if (!matchMedia('(min-width: 901px)').matches) return heading.scrollIntoView();
  // Sticky headings report where they are stuck, so measure from the row that follows.
  const first = heading.nextElementSibling as HTMLElement;
  pane.scrollTop += first.getBoundingClientRect().top - pane.getBoundingClientRect().top - 102;
};

// "[anonymous]" and its kind go after the names, not before A.
const unnamed = (c: CatalogComposer) => Number(c.sort.startsWith('['));

export function CatalogScreen() {
  const { likedTrackIds } = useLibrary();
  const { query, setQuery } = useNavSearch();
  const router = useRouter();
  const url = parseCatalogUrl(useSearchParams());
  const { level } = url;

  const composers = useServerQuery(readComposers, []);
  const composerData = composers.status === 'ready' ? composers.data : null;
  const composerList = useMemo(() => composerData?.composers ?? [], [composerData]);
  // With no composer asked for, open on the one with the most to hear.
  const fullest = useMemo(
    () =>
      composerList.reduce<CatalogComposer | null>(
        (best, c) => ((c.recordingCount ?? 0) > (best?.recordingCount ?? -1) ? c : best),
        null,
      ),
    [composerList],
  );
  const composerId = url.composerId ?? fullest?.id ?? null;

  const works = useServerQuery(composerId ? () => readComposerWorks(composerId) : null, [
    composerId,
  ]);
  const lines = works.status === 'ready' ? works.data.lines : NO_LINES;
  const firstPlayable = lines.find((line) => line.work.availability === 'playable') ?? lines[0];
  const workId = url.workId ?? firstPlayable?.work.id ?? null;

  const recordings = useServerQuery(workId ? () => readWorkRecordings(workId) : null, [workId]);

  // Searched on the server: a work's card loads one catalogue reference, but the search must reach
  // all of them (L 413 finds Kk. 9).
  const trimmed = query.trim();
  const searched = useSettled(trimmed, SEARCH_DELAY_MS);
  const hits = useServerQuery(searched.length >= 2 ? () => searchWorks(searched) : null, [
    searched,
  ]);
  // The list holds only composers with something playable; the rest are found by name.
  const composerHits = useServerQuery(
    searched.length >= 2 ? () => searchComposers(searched) : null,
    [searched],
  );

  const searching = trimmed.length >= 2;
  const settled = searched === trimmed;
  // One list of composers: the pane's own, plus any found by name with nothing playable.
  const found = settled && composerHits.status === 'ready' ? composerHits.data : null;
  const matching = useMemo(() => {
    const q = trimmed.toLowerCase();
    if (!q) return composerList;
    const listed = composerList.filter(
      (c) => c.name.toLowerCase().includes(q) || (c.era ?? '').toLowerCase().includes(q),
    );
    const ids = new Set(listed.map((c) => c.id));
    return [...listed, ...(found ?? []).filter((c) => !ids.has(c.id))].sort(
      (left, right) => (right.recordingCount ?? -1) - (left.recordingCount ?? -1),
    );
  }, [composerList, trimmed, found]);

  // Counted afresh with the works, and found even when the list doesn't hold the composer.
  const composer =
    (works.status === 'ready' ? works.data.composer : null) ??
    composerList.find((c) => c.id === composerId) ??
    null;
  const work = lines.flatMap(worksOf).find((w) => w.id === workId) ?? null;

  // On phones each level is one long page: start a new one at its top, and go back to where the
  // list was left.
  const leftAt = useRef<Record<number, number>>({});
  const shownLevel = useRef(level);
  useEffect(() => {
    window.scrollTo(0, level < shownLevel.current ? (leftAt.current[level] ?? 0) : 0);
    shownLevel.current = level;
  }, [level]);

  // The results are at the top, wherever the page was scrolled when the search was typed.
  useEffect(() => {
    if (searching) window.scrollTo(0, 0);
  }, [searching]);

  const go = (href: string) => {
    leftAt.current[level] = window.scrollY;
    router.push(href, { scroll: false });
    // Picking a result ends the search, so what was picked isn't under a page of results.
    setQuery('');
  };

  return (
    <div className="relative z-[1] flex min-h-screen flex-col pb-[var(--player-h)] max-[900px]:pb-[calc(var(--player-h)+24px)]">
      <div
        className={`hidden items-center gap-2 border-b border-rule bg-paper-2 px-5 py-[10px] font-meta text-[10px] tracking-[0.14em] text-muted uppercase ${searching || level === 0 ? '' : 'max-[900px]:flex'}`}
      >
        <Link
          href={level === 1 ? catalogHref(null) : catalogHref(composerId)}
          scroll={false}
          className="inline-flex cursor-pointer items-center gap-[6px] text-ink-2 no-underline"
        >
          <Icon name="back" size={12} />
          {level === 1 ? 'Composers' : (composer?.short ?? 'Works')}
        </Link>
        {level === 2 && work && (
          <>
            <span className="text-rule">/</span>
            <span className="text-ink">{work.catalog ?? work.title ?? <Uncached />}</span>
          </>
        )}
      </div>

      {searching && (
        <WorkResults
          key={trimmed}
          query={trimmed}
          hits={settled ? hits : { status: 'loading' }}
          // A composer's name matches works' titles too, and the composer is what was asked for;
          // but "Goldberg" is the variations before it is a composer with nothing to play.
          underComposers={matching.some((c) => c.workCount)}
          onPick={(hit) => go(catalogHref(hit.composerId, hit.workId))}
        />
      )}

      <div className="grid flex-1 grid-cols-[292px_minmax(340px,36%)_minmax(0,1fr)] max-[900px]:grid-cols-[minmax(0,1fr)]">
        <ComposerPane
          list={matching}
          searching={trimmed !== ''}
          summary={composerData}
          failure={
            composers.status === 'error' && (
              <LoadFailure
                className={PANE_FAILURE}
                what="the composers"
                error={composers.message}
                onRetry={composers.retry}
              />
            )
          }
          selectedId={composerId}
          onSelect={(c) => go(catalogHref(c.id))}
          // On a phone a search shows its composers whatever page it was typed on.
          hidden={searching ? matching.length === 0 : level !== 0}
        />
        <WorkPane
          key={composerId}
          composer={composer}
          lines={lines}
          loading={works.status === 'loading'}
          failure={
            works.status === 'error' && (
              <LoadFailure
                className={PANE_FAILURE}
                what="this composer’s works"
                error={works.message}
                onRetry={works.retry}
              />
            )
          }
          selectedId={workId}
          // The work the recordings pane shows, asked for or not, so its row is open and marked.
          linkedId={workId}
          onSelect={(w) => go(catalogHref(composerId, w.id))}
          hidden={searching || level !== 1}
        />
        <RecordingPane
          query={recordings}
          known={
            work?.title
              ? {
                  ...work,
                  title: work.title,
                  composerName: composer ? creditedAs(composer.name, work.traditional) : null,
                }
              : null
          }
          likedTrackIds={likedTrackIds}
          hidden={searching || level !== 2}
        />
      </div>
    </div>
  );
}

function useSettled<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

const PANE_FAILURE = 'px-[18px] py-4 font-display text-[14px] text-accent italic';

function WorkResults({
  query,
  hits: found,
  underComposers,
  onPick,
}: {
  query: string;
  hits: ServerQuery<WorkSearchHit[]>;
  underComposers: boolean;
  onPick: (hit: WorkSearchHit) => void;
}) {
  const [opened, setOpened] = useState(false);
  const hits = found.status === 'ready' ? found.data : [];
  const works = `${hits.length} work${hits.length === 1 ? '' : 's'} matching “${query}”`;
  if (underComposers && found.status !== 'error' && hits.length === 0) return null;
  const open = opened || !underComposers;
  return (
    <div className="border-b border-rule bg-paper-2 px-5 py-3">
      {underComposers && hits.length > 0 ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpened(!opened)}
          className="cursor-pointer font-meta text-[9.5px] tracking-[0.2em] text-ink-2 uppercase"
        >
          {open ? 'Hide' : 'Show'} {works}
        </button>
      ) : (
        <div className="font-meta text-[9.5px] tracking-[0.2em] text-muted uppercase">
          {found.status === 'loading'
            ? `Searching for “${query}”…`
            : found.status === 'error'
              ? `Search failed: ${found.message}`
              : hits.length > 0
                ? works
                : `Nothing matching “${query}”`}
        </div>
      )}
      {open && hits.length > 0 && (
        <div className="mt-2 flex flex-col">
          {hits.map((hit) => (
            <button
              key={hit.workId}
              type="button"
              onClick={() => onPick(hit)}
              className="flex cursor-pointer items-baseline gap-3 border-b border-rule/40 py-[6px] text-left last:border-b-0"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-ink">
                  {hit.title ?? <Uncached />}
                  {hit.nickname && <span className="text-muted"> “{hit.nickname}”</span>}
                </span>
                <span className="block truncate font-meta text-[10px] text-muted">
                  {hit.composerName}
                  {hit.references.length > 0 && <> · {hit.references.join(' · ')}</>}
                </span>
              </span>
              <span className="shrink-0 font-meta text-[10px] text-muted tabular-nums">
                {hit.recordingCount === 0
                  ? 'no recordings'
                  : `${hit.recordingCount} recording${hit.recordingCount === 1 ? '' : 's'}`}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const PANE =
  'thin-bar flex min-w-0 max-h-[calc(100vh-var(--nav-h)-var(--player-h))] flex-col overflow-y-auto border-r border-rule last:border-r-0 max-[900px]:max-h-none max-[900px]:overflow-y-visible max-[900px]:border-r-0';

function PaneHead({
  title,
  count,
  children,
  phone = true,
}: {
  title: string;
  count?: string;
  children?: ReactNode;
  /** A phone's breadcrumb already names the works and recordings pages. */
  phone?: boolean;
}) {
  return (
    <div
      className={`sticky top-0 z-[3] flex h-[38px] shrink-0 items-center gap-[10px] border-b border-rule bg-paper pl-[18px] max-[900px]:px-4 ${title === 'Recordings' ? 'pr-7' : 'pr-[18px]'} ${phone ? 'max-[900px]:relative' : 'max-[900px]:hidden'}`}
    >
      <span className="font-meta text-[9.5px] tracking-[0.2em] text-muted uppercase">{title}</span>
      {children}
      {count && (
        <span className="ml-auto font-meta text-[9.5px] tracking-[0.14em] text-muted uppercase tabular-nums">
          {count}
        </span>
      )}
    </div>
  );
}

function PaneEmpty({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center px-[26px] py-10 text-center">
      <p className="m-0 max-w-[26ch] font-display text-[15px] leading-[1.5] text-muted italic">
        {children}
      </p>
    </div>
  );
}

function ComposerPane({
  list,
  searching,
  summary,
  failure,
  selectedId,
  onSelect,
  hidden,
}: {
  list: CatalogComposer[];
  /** The list is then the matches, best known first, not the A–Z. */
  searching: boolean;
  summary: CatalogComposerList | null;
  failure: ReactNode;
  selectedId: string | null;
  onSelect: (c: CatalogComposer) => void;
  hidden: boolean;
}) {
  // Locale-aware so Pärt files under P.
  const groups = useMemo(() => {
    if (searching) return list.length > 0 ? [{ letter: null, items: list }] : [];
    const sorted = [...list].sort(
      (a, b) => unnamed(a) - unnamed(b) || a.sort.localeCompare(b.sort, 'en'),
    );
    const out: { letter: string | null; items: CatalogComposer[] }[] = [];
    for (const c of sorted) {
      const letter = unnamed(c) ? 'No named composer' : (c.sort[0] ?? '?').toUpperCase();
      if (out.length === 0 || out[out.length - 1].letter !== letter) {
        out.push({ letter, items: [] });
      }
      out[out.length - 1].items.push(c);
    }
    return out;
  }, [list, searching]);

  return (
    <div className={`${PANE} ${hidden ? 'max-[900px]:hidden' : ''}`}>
      <PaneHead title="Composers" count={list.length.toLocaleString('en')}>
        <Link
          href="/catalog/timeline"
          className="font-display text-[13px] text-ink-2 italic underline decoration-rule underline-offset-[3px] hover:text-ink"
        >
          Timeline →
        </Link>
      </PaneHead>
      {!searching && groups.length > 1 && (
        <div className="sticky top-[38px] z-[2] flex h-[28px] items-center justify-between border-b border-rule bg-paper px-[18px] font-meta text-[11px] text-ink-2 max-[900px]:static max-[900px]:h-[40px] max-[900px]:justify-start max-[900px]:gap-x-[18px] max-[900px]:overflow-x-auto max-[900px]:px-4 max-[900px]:text-[13px] max-[900px]:[mask-image:linear-gradient(to_right,#000_calc(100%-56px),transparent)]">
          {groups.map(
            (g, i) =>
              // A to Z once each: an accented surname can open a second group for its letter.
              /^[A-Z]$/.test(g.letter ?? '') &&
              groups.findIndex((other) => other.letter === g.letter) === i && (
                <button
                  key={g.letter}
                  type="button"
                  onClick={(e) => toLetter(e.currentTarget, g.letter!)}
                  className="cursor-pointer py-1 hover:text-ink"
                >
                  {g.letter}
                </button>
              ),
          )}
        </div>
      )}
      {failure}
      {groups.map((g) => (
        // Keyed by the first composer, not the letter: an accented surname can split a letter in
        // two.
        <Fragment key={g.items[0].id}>
          {g.letter && (
            <div
              data-letter={g.letter}
              className="sticky top-[64px] z-[1] max-[900px]:scroll-mt-[60px] bg-paper px-[18px] pt-3 pb-1 font-display text-[15px] text-accent italic max-[900px]:top-0 max-[900px]:px-4"
            >
              {g.letter}
            </div>
          )}
          {g.items.map((c) => (
            <button
              key={c.id}
              type="button"
              ref={selectedId === c.id ? intoPane : undefined}
              onClick={() => onSelect(c)}
              className={`grid w-full cursor-pointer grid-cols-[30px_minmax(0,1fr)] items-center gap-[11px] px-[18px] py-[7px] text-left hover:bg-paper-2 max-[900px]:px-4 ${
                selectedId === c.id ? 'bg-paper-3' : ''
              }`}
            >
              <span
                className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center overflow-hidden rounded-full font-display text-[11px] shadow-[inset_0_0_0_1px_var(--rule)] ${
                  selectedId === c.id ? 'bg-paper text-ink-2' : 'bg-paper-2 text-muted'
                }`}
              >
                <ComposerFace
                  // Initials of the name as the row spells it, given name first.
                  name={
                    searching || unnamed(c)
                      ? c.name
                      : c.sort
                          .split(', ')
                          .reverse()
                          .map((part) => part[0])
                          .join(' ')
                  }
                  image={c.image}
                />
              </span>
              <span className="flex min-w-0 flex-col gap-px">
                <span
                  className={`block truncate font-display text-[16px] leading-[1.15] ${
                    selectedId === c.id ? 'font-semibold' : ''
                  }`}
                >
                  {searching || unnamed(c) ? c.name : c.sort}
                </span>
                <span className="flex items-baseline gap-2 font-meta text-[9.5px] tracking-[0.04em] text-muted">
                  <span className="min-w-0 truncate">{c.years || '—'}</span>
                  <span className="ml-auto shrink-0 tabular-nums">
                    {c.workCount === null
                      ? 'not counted'
                      : c.workCount === 0
                        ? 'nothing playable'
                        : `${c.workCount.toLocaleString('en')} playable · ${(c.recordingCount ?? 0).toLocaleString('en')} rec.`}
                  </span>
                </span>
              </span>
            </button>
          ))}
        </Fragment>
      ))}
      {list.length === 0 && !failure && <PaneEmpty>No composer matches that search.</PaneEmpty>}
      {summary && !searching && <UnlistedComposers summary={summary} />}
    </div>
  );
}

// The list is counted ahead of time (`catalog_composer`): say what it leaves out and how old the
// counts are, rather than let it pass for every composer.
function UnlistedComposers({ summary }: { summary: CatalogComposerList }) {
  const { withNothingPlayable, uncounted, countedSince } = summary;
  if (withNothingPlayable === 0 && uncounted === 0 && !countedSince) return null;
  return (
    <p className="m-0 px-[18px] pt-3 pb-5 font-meta text-[10px] leading-[1.5] text-muted max-[900px]:px-4">
      Only composers with a playable work are listed.
      {withNothingPlayable > 0 &&
        ` ${withNothingPlayable.toLocaleString()} more have works in the catalogue but nothing playable.`}
      {uncounted > 0 && ` ${uncounted.toLocaleString()} have not been counted yet.`}
      {(withNothingPlayable > 0 || uncounted > 0) && ' Search a name to find them.'}
      {countedSince && ` Counts as of ${new Date(countedSince).toLocaleDateString()} or later.`}
    </p>
  );
}

function ComposerFace({ name, image }: { name: string; image: string | null }) {
  const [failed, setFailed] = useState(false);
  if (!image || failed) return <>{initialsOf(name)}</>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- Spotify serves already-sized art
    <img
      src={image}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover [filter:grayscale(0.3)_sepia(0.1)]"
    />
  );
}

function worksOf(line: CatalogLine): CatalogWork[] {
  return [line.work, ...line.others];
}

const searchable = (text: string) => ` ${normalizeMetadataText(text)}`;

// Each word of the query starts a word of the line: "bwv 1007" and "cello suite" both work, and
// "100" finds BWV 100 and 1007 but not 2100.
function lineMatcher(query: string): (line: CatalogLine) => boolean {
  const words = searchable(query.replace(/(\p{L})(?=\d)/gu, '$1 '))
    .split(' ')
    .filter(Boolean);
  return (line) => {
    const text = searchable(
      [
        line.system,
        line.number,
        ...worksOf(line).flatMap((w) => [w.title, w.catalog, w.note]),
      ].join(' '),
    );
    return words.every((word) => text.includes(` ${word}`));
  };
}

// A catalogue this short is easier to read whole than to open chapter by chapter.
const SHORT_CATALOGUE = 60;

function WorkPane({
  composer,
  lines,
  loading,
  failure,
  selectedId,
  linkedId,
  onSelect,
  hidden,
}: {
  composer: CatalogComposer | null;
  lines: CatalogLine[];
  loading: boolean;
  failure: ReactNode;
  selectedId: string | null;
  /** The work the address names, whose chapter opens by itself. */
  linkedId: string | null;
  onSelect: (w: CatalogWork) => void;
  hidden: boolean;
}) {
  const [query, setQuery] = useState('');
  const [playableOnly, setPlayableOnly] = useState(false);
  const [byForm, setByForm] = useState(false);
  // What the reader opened or closed, over the default.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  const workCount = lines.reduce((count, line) => count + worksOf(line).length, 0);
  const numbered = lines.some((line) => line.system !== null);
  const shown = useMemo(() => {
    const matches = lineMatcher(query);
    return lines.filter(
      (line) =>
        (!playableOnly || worksOf(line).some((w) => w.availability === 'playable')) &&
        matches(line),
    );
  }, [lines, query, playableOnly]);
  const sections = useMemo(
    () => (byForm ? sectionsByForm(shown) : sectionsByNumber(shown)),
    [shown, byForm],
  );

  if (!composer) {
    return (
      <div className={`${PANE} ${hidden ? 'max-[900px]:hidden' : ''}`}>
        <PaneHead phone={false} title="Works" />
        <PaneEmpty>Choose a composer to see their catalogue.</PaneEmpty>
      </div>
    );
  }

  const openByDefault =
    query.trim() !== '' || shown.length <= SHORT_CATALOGUE || sections.length === 1;

  return (
    <div className={`${PANE} ${hidden ? 'max-[900px]:hidden' : ''}`}>
      <PaneHead
        phone={false}
        title="Works"
        count={loading ? undefined : workCount.toLocaleString()}
      />

      <div className="relative border-b border-rule px-[18px] pt-4 pb-[14px] max-[900px]:px-4 max-[900px]:pt-[14px] max-[900px]:pb-3">
        <div className="flex items-start gap-[14px]">
          <span className="flex h-[62px] w-[62px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-paper-2 font-display text-[20px] text-muted shadow-[inset_0_0_0_1px_var(--rule),0_10px_24px_-14px_rgba(40,30,10,0.5)] max-[900px]:h-[52px] max-[900px]:w-[52px]">
            <ComposerFace name={composer.name} image={composer.image} />
          </span>
          <div className="min-w-0">
            <div className="font-display text-2xl leading-[1.08] font-medium max-[900px]:text-[21px]">
              {composer.name}
            </div>
            <div className="mt-[2px] font-display text-[13px] text-muted italic">
              {composer.years || 'dates unknown'}
            </div>
          </div>
        </div>
        <div className="mt-[10px] flex flex-wrap gap-x-6 gap-y-1">
          <Fact k="Era" v={composer.era ?? '—'} />
          <Fact k="Works" v={loading ? '…' : workCount.toLocaleString()} />
          <Fact k="Playable" v={composer.workCount?.toLocaleString('en') ?? 'not counted'} />
          <Fact k="Recordings" v={composer.recordingCount?.toLocaleString() ?? 'not counted'} />
        </div>
      </div>

      {lines.length > 0 && (
        <div className="border-b border-rule px-[18px] py-[10px] max-[900px]:px-4">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={numbered ? 'Find a number or title' : 'Find a title'}
            aria-label={`Find a work by ${composer.name}`}
            className="w-full border-b border-rule bg-transparent py-1 font-display text-[15px] text-ink outline-none placeholder:text-muted placeholder:italic focus:border-ink-2 max-[900px]:text-[16px]"
          />
          <div className="mt-[9px] flex flex-wrap items-center gap-x-4 gap-y-2 font-meta text-[9.5px] tracking-[0.12em] uppercase">
            {numbered && (
              <span className="flex gap-3">
                <Choice on={!byForm} onClick={() => setByForm(false)}>
                  By number
                </Choice>
                <Choice on={byForm} onClick={() => setByForm(true)}>
                  By form
                </Choice>
              </span>
            )}
            <label className="ml-auto flex cursor-pointer items-center gap-[6px] text-muted">
              <input
                type="checkbox"
                checked={playableOnly}
                onChange={(event) => setPlayableOnly(event.target.checked)}
                className="accent-[var(--accent)]"
              />
              Playable only
            </label>
          </div>
        </div>
      )}

      {failure}
      {shown.length === 0 && !failure && (
        <PaneEmpty>
          {loading
            ? 'Reading the catalogue…'
            : lines.length === 0
              ? 'No works are recorded for this composer yet.'
              : 'No work here matches that.'}
        </PaneEmpty>
      )}
      {sections.map((section) => {
        const open =
          toggled[section.key] ??
          (openByDefault ||
            section.lines.some((line) => worksOf(line).some((w) => w.id === linkedId)));
        return (
          <Fragment key={section.key}>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setToggled({ ...toggled, [section.key]: !open })}
              className="sticky top-[38px] z-[2] grid w-full cursor-pointer grid-cols-[12px_1fr_auto] items-baseline gap-2 border-b border-rule bg-paper px-[18px] py-[10px] text-left hover:bg-paper-2 max-[900px]:top-0 max-[900px]:px-4"
            >
              <span
                aria-hidden
                className={`font-meta text-[10px] text-muted transition-transform ${open ? 'rotate-90' : ''}`}
              >
                ›
              </span>
              <span className="min-w-0 truncate font-display text-[16px] leading-[1.2]">
                {section.name ?? section.range}
                {section.name && section.range && (
                  <span className="ml-2 font-meta text-[9.5px] tracking-[0.06em] whitespace-nowrap text-muted">
                    {section.range}
                  </span>
                )}
              </span>
              <span className="font-meta text-[10px] text-muted tabular-nums">
                {section.lines.length}
              </span>
            </button>
            {open &&
              section.lines.map((line) => (
                <LineRow
                  key={line.work.id}
                  line={line}
                  selectedId={selectedId}
                  linkedId={linkedId}
                  composerName={composer.name}
                  onSelect={onSelect}
                />
              ))}
          </Fragment>
        );
      })}
    </div>
  );
}

function Choice({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`cursor-pointer border-b uppercase ${on ? 'border-accent text-ink' : 'border-transparent text-muted'}`}
    >
      {children}
    </button>
  );
}

function LineRow({
  line,
  selectedId,
  linkedId,
  composerName,
  onSelect,
}: {
  line: CatalogLine;
  selectedId: string | null;
  linkedId: string | null;
  composerName: string;
  onSelect: (w: CatalogWork) => void;
}) {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? line.others.some((w) => w.id === linkedId);
  const playable = line.others.filter((w) => w.availability === 'playable').length;
  return (
    <>
      <WorkRow
        work={line.work}
        reference={line.system ? `${line.system} ${line.number}` : line.work.catalog}
        selected={selectedId === line.work.id}
        linked={linkedId === line.work.id}
        composerName={composerName}
        onSelect={onSelect}
      />
      {line.others.length > 0 && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setToggled(!open)}
          className="block w-full cursor-pointer pr-[18px] pb-[9px] pl-[38px] text-left font-meta text-[10px] tracking-[0.14em] text-muted uppercase hover:text-ink max-[900px]:pr-4 max-[900px]:pl-9"
        >
          {open ? '−' : '+'} {line.others.length} more under {line.system} {line.number}
          {playable > 0 && ` · ${playable} playable`}
        </button>
      )}
      {open && (
        <div className="ml-[18px] border-l border-rule max-[900px]:ml-4">
          {line.others.map((work) => (
            <WorkRow
              key={work.id}
              work={work}
              reference={work.catalog}
              selected={selectedId === work.id}
              linked={linkedId === work.id}
              composerName={composerName}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </>
  );
}

function WorkRow({
  work: w,
  reference,
  selected,
  linked,
  composerName,
  onSelect,
}: {
  work: CatalogWork;
  reference: string | null;
  selected: boolean;
  linked: boolean;
  composerName: string;
  onSelect: (w: CatalogWork) => void;
}) {
  // Opened from a link, the work can be far down its chapter.
  const row = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (linked) row.current?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only as the row first appears
  }, []);
  return (
    <button
      ref={row}
      type="button"
      onClick={() => onSelect(w)}
      className={`grid w-full scroll-mt-[90px] cursor-pointer grid-cols-[1fr_auto] items-baseline gap-3 py-[9px] pr-[18px] pl-[38px] text-left hover:bg-paper-2 max-[900px]:pr-4 max-[900px]:pl-9 ${
        selected ? 'bg-paper-3' : ''
      }`}
    >
      <span
        className={`min-w-0 font-display text-[16px] leading-[1.2] ${selected ? 'font-semibold' : ''} ${
          w.availability === 'playable' ? '' : 'text-muted'
        }`}
      >
        {w.title ?? <Uncached />}
        {w.nickname && (
          <>
            , <span className="text-accent italic">“{w.nickname}”</span>
          </>
        )}
        {w.traditional && (
          <span className="block text-[13px] text-muted italic">
            {creditedAs(composerName, true)}
          </span>
        )}
        <span className="mt-[2px] flex items-baseline gap-2 font-meta text-[10px] tracking-[0.1em] text-muted uppercase">
          {[
            reference,
            w.year,
            w.movementCount > 0 && `${w.movementCount} mvt${w.movementCount !== 1 ? 's' : ''}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {/* Under the title, so a status never squeezes it onto another line. */}
        {(w.note || w.availability !== 'playable' || !w.inMusicBrainz) && (
          <span className="block text-[12.5px] font-normal text-muted italic">
            {[
              w.note,
              w.availability === 'unmatched' && 'not on Spotify yet',
              w.availability === 'held_back' && 'not confirmed as classical',
              w.availability !== 'playable' &&
                w.availability !== 'unmatched' &&
                w.availability !== 'held_back' &&
                'no recording known',
              !w.inMusicBrainz && 'not in MusicBrainz',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        )}
      </span>
      <span className="font-display text-[12px] whitespace-nowrap text-muted italic">
        {w.availability === 'playable' && (
          <>
            <b className="font-semibold text-ink-2 not-italic">{w.recordingCount}</b> rec.
          </>
        )}
      </span>
    </button>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <span className="flex flex-col gap-px">
      <span className="font-meta text-[8.5px] tracking-[0.18em] text-muted uppercase">{k}</span>
      <span className="font-display text-[13px] text-ink-2">{v}</span>
    </span>
  );
}

function RecordingPane({
  query,
  known,
  likedTrackIds,
  hidden,
}: {
  query: ServerQuery<{ header: CatalogWorkHeader | null; recordings: CatalogRecording[] }>;
  /** The work as the list has it, to name it while its recordings load. */
  known: CatalogWorkHeader | null;
  likedTrackIds: Set<string>;
  hidden: boolean;
}) {
  if (query.status === 'error') {
    return (
      <div className={`${PANE} ${hidden ? 'max-[900px]:hidden' : ''}`}>
        <PaneHead phone={false} title="Recordings" />
        <LoadFailure
          className={PANE_FAILURE}
          what="this work’s recordings"
          error={query.message}
          onRetry={query.retry}
        />
      </div>
    );
  }
  const loading = query.status === 'loading';
  const header = query.status === 'ready' ? query.data.header : known;
  const likedIn = (r: CatalogRecording) => r.trackIds.filter((id) => likedTrackIds.has(id)).length;
  const recordings = (query.status === 'ready' ? query.data.recordings : [])
    .map((recording) => ({ ...recording, liked: likedIn(recording) }))
    .sort((left, right) => right.liked - left.liked);
  if (!header) {
    return (
      <div className={`${PANE} ${hidden ? 'max-[900px]:hidden' : ''}`}>
        <PaneHead phone={false} title="Recordings" />
        <PaneEmpty>
          Pick a work and every recording of it in the catalogue appears here — the same music,
          differently argued.
        </PaneEmpty>
      </div>
    );
  }

  const mostLiked = recordings.find((r) => r.liked > 0)?.recordingId ?? null;
  const earliest = recordings.reduce<(typeof recordings)[number] | null>(
    (best, r) =>
      r.year !== null && (best === null || r.year < (best.year ?? Infinity)) ? r : best,
    null,
  );

  return (
    <div className={`${PANE} ${hidden ? 'max-[900px]:hidden' : ''}`}>
      <PaneHead
        phone={false}
        title="Recordings"
        count={
          loading
            ? undefined
            : recordings.length > 0 && recordings.every((r) => r.popularity === null)
              ? `${recordings.length} · unranked`
              : String(recordings.length)
        }
      />

      <div className="relative overflow-hidden border-b border-rule px-[26px] pt-[22px] pb-[18px] max-[900px]:px-4 max-[900px]:pt-[18px] max-[900px]:pb-[14px]">
        <div className="mb-[7px] font-meta text-[9px] tracking-[0.2em] text-muted uppercase">
          {header.composerName ?? <Missing>composer</Missing>}
        </div>
        <h2 className="m-0 font-display text-[34px] leading-[1.04] font-medium text-balance max-[900px]:text-[27px]">
          {header.title}
          {header.nickname && (
            <>
              , <span className="text-accent italic">“{header.nickname}”</span>
            </>
          )}
        </h2>
        <div className="mt-[9px] flex flex-wrap items-baseline gap-x-3 gap-y-[6px] font-display text-[13.5px] text-muted italic">
          {header.catalog && (
            <span className="font-meta text-[10px] tracking-[0.14em] text-ink-2 uppercase not-italic">
              {header.catalog}
            </span>
          )}
          {header.year && <span>composed {header.year}</span>}
          {header.movementCount > 0 && (
            <>
              <span className="text-rule">·</span>
              <span>
                {header.movementCount} movement{header.movementCount !== 1 ? 's' : ''}
              </span>
            </>
          )}
          <span className="text-rule">·</span>
          <span>{header.genre ?? 'form not recorded'}</span>
        </div>
      </div>

      <div className="pt-1 pb-10">
        {recordings.length === 0 && (
          <PaneEmpty>
            {loading
              ? 'Reading the recordings…'
              : 'We have no Spotify track of this work that we count as classical.'}
          </PaneEmpty>
        )}
        {recordings.map((r, i) => (
          <Fragment key={r.recordingId}>
            <RecordingTile
              workId={header.id}
              recording={r}
              layout="row"
              liked={r.liked}
              badge={
                r.recordingId === mostLiked ? (
                  <Badge>Your reference</Badge>
                ) : earliest?.recordingId === r.recordingId ? (
                  <Badge>Earliest</Badge>
                ) : null
              }
            />
            {/* The first row's movements, so the pane can be heard and read without leaving it. */}
            {i === 0 && !r.unmatched && (
              <RecordingProgramme workId={header.id} recordingId={r.recordingId} />
            )}
          </Fragment>
        ))}
        <Arrangements
          workId={header.id}
          layout="row"
          heading={(count) => (
            <h3 className="m-0 border-b border-rule px-[26px] pt-7 pb-[10px] font-display text-[18px] font-medium italic max-[900px]:px-4">
              Arrangements and versions
              <span className="ml-2 font-meta text-[10px] text-muted not-italic">{count}</span>
            </h3>
          )}
        />
      </div>
    </div>
  );
}

const PROGRAMME_ROWS = 8;

/** What the recording in the row above plays, with a way to start it. */
function RecordingProgramme({ workId, recordingId }: { workId: string; recordingId: string }) {
  const { rememberWork } = useLibrary();
  const { play } = usePlayerActions();
  const [all, setAll] = useState(false);
  const page = useServerQuery(() => readWorkPage(workId, recordingId), [workId, recordingId]);
  if (page.status !== 'ready' || !page.data) return null;
  const { work } = page.data;
  const first = playable(work.movements)[0];
  const shown = all ? work.movements : work.movements.slice(0, PROGRAMME_ROWS);
  return (
    <div className="border-b border-rule bg-paper-2/50 px-[26px] pt-3 pb-4 max-[900px]:px-4">
      <div className="mb-2 flex items-center gap-4">
        {first && (
          <button
            type="button"
            onClick={() => {
              rememberWork(work);
              play(queueFrom(work.movements, first));
            }}
            className="inline-flex cursor-pointer items-center gap-[8px] rounded-[2px] bg-ink py-[7px] pr-[13px] pl-[11px] font-meta text-[9.5px] tracking-[0.18em] text-paper uppercase transition-colors duration-150 hover:bg-accent active:scale-95"
          >
            <Icon name="play" size={11} />
            Play
          </button>
        )}
        <span className="font-display text-[13px] text-muted italic">on this recording</span>
      </div>
      <div className="flex min-w-0 flex-col">
        <MovementList variant="summary" movements={shown} />
      </div>
      {shown.length < work.movements.length && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-2 cursor-pointer pl-[38px] font-meta text-[10px] tracking-[0.12em] text-muted uppercase hover:text-ink"
        >
          + {work.movements.length - shown.length} more
        </button>
      )}
    </div>
  );
}

/** A held work the MusicBrainz cache has no row for: kept in the list, and said so. */
function Uncached() {
  return (
    <span className="font-meta text-[0.62em] tracking-[0.14em] text-muted uppercase italic">
      work not in the MusicBrainz cache
    </span>
  );
}
