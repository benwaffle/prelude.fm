'use client';

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { usePlayer, usePlayerActions } from '@/lib/spotify-player-context';
import { LoadFailure } from '../LoadFailure';
import { useLibrary } from '@/lib/library-context';
import { useNavSearch } from '../AppShell';
import { ERAS, playable, queueFrom, type LibraryWork, type Movement } from '@/lib/prelude';
import { Icon } from '../Icon';
import { WorkCard } from './WorkCard';
import { ComposerStrip } from './ComposerStrip';
import { GapStrip } from './GapStrip';

type Sort = 'added' | 'composer' | 'era';

const SORTS: [Sort, string][] = [
  ['added', 'Recently liked'],
  ['composer', 'Composer'],
  ['era', 'Era'],
];

// Drawing over a thousand cards takes a phone seconds, so they are drawn as the reader nears them.
const CARDS_AT_ONCE = 40;
const DRAW_AHEAD = '3000px';
// Kept between visits to the page, so coming back lands where the reader left.
let lastDrawn = CARDS_AT_ONCE;

// Albums we couldn't match to works are counted as albums, not passed off as works.
function tally(works: LibraryWork[]): string {
  const albums = works.filter((w) => w.unmatched).length;
  const plural = (n: number, noun: string) => `${n} ${noun}${n !== 1 ? 's' : ''}`;
  return [
    works.length > albums && plural(works.length - albums, 'work'),
    albums > 0 && plural(albums, 'album'),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function LibraryScreen() {
  const { works, gapTracks, complete, refreshing, error, matchFailure, toggleLike } = useLibrary();
  const { currentTrack } = usePlayer();
  const { play } = usePlayerActions();
  const { query, setQuery } = useNavSearch();
  const [sort, setSort] = useState<Sort>('added');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawn, setDrawn] = useState(lastDrawn);
  useEffect(() => {
    lastDrawn = drawn;
  }, [drawn]);
  const drawMore = useCallback(
    () => startTransition(() => setDrawn((count) => count + CARDS_AT_ONCE)),
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const likedWorks = useMemo(() => {
    let list = works.filter((w) => w.movements.some((m) => m.liked));

    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (w) =>
          (w.composerFull ?? '').toLowerCase().includes(q) ||
          (w.title ?? '').toLowerCase().includes(q) ||
          (w.nickname ?? '').toLowerCase().includes(q) ||
          (w.catalog ?? '').toLowerCase().includes(q) ||
          (w.performer ?? '').toLowerCase().includes(q),
      );
    }

    if (sort === 'composer') {
      return [...list].sort(
        (a, b) =>
          // Works with no composer on record go last, not first.
          Number(a.composerFull === null) - Number(b.composerFull === null) ||
          (a.composerFull ?? '').localeCompare(b.composerFull ?? '', 'en') ||
          (a.title ?? '').localeCompare(b.title ?? '', 'en'),
      );
    }
    if (sort === 'era') {
      // Composers with unknown dates sort last rather than masquerading as the most recent.
      const rank = (w: LibraryWork) => (w.era === null ? ERAS.length : ERAS.indexOf(w.era));
      return [...list].sort(
        (a, b) =>
          rank(a) - rank(b) || (a.composerFull ?? '').localeCompare(b.composerFull ?? '', 'en'),
      );
    }
    return [...list].sort((a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? ''));
  }, [works, query, sort]);

  const groups = useMemo(() => {
    if (sort === 'added') {
      return [{ key: null as string | null, works: likedWorks, count: likedWorks.length }];
    }
    const by = new Map<string, LibraryWork[]>();
    for (const w of likedWorks) {
      const key =
        sort === 'composer' ? (w.composerFull ?? 'Composer unknown') : (w.era ?? 'Era unknown');
      const bucket = by.get(key);
      if (bucket) bucket.push(w);
      else by.set(key, [w]);
    }
    return Array.from(by, ([key, group]) => ({ key, works: group, count: group.length }));
  }, [likedWorks, sort]);

  // The first `drawn` cards, in the groups they fall in.
  const drawnGroups = groups.reduce<{ left: number; groups: typeof groups }>(
    ({ left, groups: before }, group) =>
      left <= 0
        ? { left, groups: before }
        : {
            left: left - group.works.length,
            groups: [...before, { ...group, works: group.works.slice(0, left) }],
          },
    { left: drawn, groups: [] },
  ).groups;

  const playFrom = useCallback(
    (work: LibraryWork, movement: Movement) => {
      const queue = queueFrom(work.movements, movement);
      if (queue.length > 0) play(queue);
    },
    [play],
  );

  const playWork = useCallback(
    (work: LibraryWork) => {
      const here = playable(work.movements);
      const first = here.find((m) => m.liked) ?? here[0];
      if (first) playFrom(work, first);
    },
    [playFrom],
  );

  const playingTrackId = currentTrack?.id ?? null;

  const playAll = () => {
    const first = likedWorks[0];
    if (!first) return;
    playWork(first);
  };

  return (
    // overflow-x-clip, not overflow-hidden: it contains the gradient bleed without becoming a
    // scroll container, so the sticky headings still stick.
    <main className="relative z-[1] mx-auto max-w-[1280px] overflow-x-clip px-6 pb-[180px] max-[900px]:px-4 max-[900px]:pb-[132px]">
      <Masthead works={likedWorks} complete={complete} refreshing={refreshing} />

      <Toolbar
        sort={sort}
        setSort={setSort}
        onPlayAll={playAll}
        disabled={likedWorks.length === 0}
      />

      {groups.length > 1 && (
        <GroupIndex groups={groups} onJump={() => flushSync(() => setDrawn(likedWorks.length))} />
      )}

      {error && (
        <p className="py-10 font-display text-[15px] text-accent italic">
          Spotify wouldn’t hand over your library: {error}
        </p>
      )}

      {!error && matchFailure && (
        <LoadFailure
          className="py-10 font-display text-[15px] text-accent italic"
          what="the works your liked songs belong to"
          error={matchFailure.message}
          onRetry={matchFailure.retry}
        />
      )}

      {!error && !matchFailure && likedWorks.length === 0 && (
        <p className="py-16 font-display text-[15px] text-muted italic">
          {!complete
            ? 'Reading your liked songs…'
            : query.trim()
              ? `Nothing in your library matches “${query.trim()}”.`
              : 'Nothing here yet. Like a movement on Spotify and it will appear.'}
        </p>
      )}

      {drawnGroups.map((group) => (
        <section
          key={group.key ?? 'all'}
          id={group.key ? `g-${slug(group.key)}` : undefined}
          className="scroll-mt-[70px] [&+&]:mt-[6px]"
        >
          {group.key && (
            <div className="sticky top-[var(--nav-h)] z-[5] flex items-baseline gap-3 border-b border-transparent bg-paper pt-[26px] pb-[6px] max-[900px]:pt-5 max-[900px]:pb-1">
              <span className="font-display text-[22px] font-medium whitespace-nowrap max-[900px]:text-[18px]">
                {group.key}
              </span>
              <span className="h-px flex-1 self-center bg-rule" />
              <span className="font-meta text-[9.5px] tracking-[0.18em] whitespace-nowrap text-muted uppercase">
                {tally(group.works)}
              </span>
            </div>
          )}
          {group.works.map((w) => (
            <WorkCard
              key={w.id}
              work={w}
              playingTrackId={holds(w, playingTrackId) ? playingTrackId : null}
              selectedId={
                w.movements.some((m) => `${w.id}-${m.n}` === selectedId) ? selectedId : null
              }
              onSelect={setSelectedId}
              onPlayMovement={playFrom}
              onPlayWork={playWork}
              onToggleLike={toggleLike}
              underComposer={sort === 'composer'}
            />
          ))}
        </section>
      ))}

      {drawn < likedWorks.length && <DrawMore key={drawn} onNear={drawMore} />}

      {/* Half a library's composers and gaps would pass for the whole's. */}
      {complete ? (
        <>
          <ComposerStrip works={likedWorks} onPick={setQuery} />
          <GapStrip tracks={gapTracks} />
        </>
      ) : (
        likedWorks.length > 0 &&
        !error &&
        !matchFailure && (
          <p className="py-10 font-display text-[15px] text-muted italic">
            Reading the rest of your liked songs…
          </p>
        )
      )}
    </main>
  );
}

function DrawMore({ onNear }: { onNear: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) onNear();
      },
      { rootMargin: DRAW_AHEAD },
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [onNear]);
  return <div ref={ref} aria-hidden />;
}

function holds(work: LibraryWork, trackId: string | null): boolean {
  return trackId !== null && work.movements.some((m) => m.trackId === trackId);
}

function slug(key: string): string {
  return key.replace(/[^a-z0-9]/gi, '');
}

function Masthead({
  works,
  complete,
  refreshing,
}: {
  works: LibraryWork[];
  complete: boolean;
  refreshing: boolean;
}) {
  const likedCount = works.reduce((a, w) => a + w.movements.filter((m) => m.liked).length, 0);
  const totalMs = works.reduce(
    (a, w) => a + w.movements.reduce((b, m) => b + (m.liked ? (m.durationMs ?? 0) : 0), 0),
    0,
  );
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.round((totalMs % 3_600_000) / 60_000);
  const composers = new Set(works.map((w) => w.composerFull)).size;

  return (
    <div className="flex flex-wrap items-baseline justify-between gap-6 pt-[26px] pb-1 max-[900px]:pt-3 max-[900px]:pb-0">
      <div className="flex items-center gap-3 text-muted max-[900px]:hidden">
        <span className="text-[10.5px] font-semibold tracking-[0.18em] uppercase">
          Your library
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-baseline gap-2 font-display text-[15px] text-muted italic">
        {!complete ? (
          <span>gathering…</span>
        ) : (
          <>
            <Tally value={likedCount} unit="movements" />
            <span className="text-rule">·</span>
            <Tally value={works.length} unit="works" />
            <span className="text-rule">·</span>
            <Tally value={composers} unit="composers" />
            <span className="text-rule">·</span>
            <b className="font-semibold whitespace-nowrap text-ink not-italic">
              {hours}h {minutes}m
            </b>
            {/* The counts are stale until the refresh lands; say so. */}
            {refreshing && (
              <>
                <span className="text-rule">·</span>
                <span className="whitespace-nowrap">updating…</span>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Tally({ value, unit }: { value: number; unit: string }) {
  return (
    <span className="flex items-baseline gap-2">
      <b className="font-semibold whitespace-nowrap text-ink not-italic">{value}</b>{' '}
      {value === 1 ? unit.slice(0, -1) : unit}
    </span>
  );
}

function Toolbar({
  sort,
  setSort,
  onPlayAll,
  disabled,
}: {
  sort: Sort;
  setSort: (s: Sort) => void;
  onPlayAll: () => void;
  disabled: boolean;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-rule py-[14px] max-[900px]:flex-wrap max-[900px]:gap-2 max-[900px]:py-3">
      <button
        type="button"
        onClick={onPlayAll}
        disabled={disabled}
        className="inline-flex cursor-pointer items-center gap-[9px] rounded-[2px] bg-ink py-[9px] pr-[15px] pl-[13px] font-meta text-[10px] tracking-[0.18em] text-paper uppercase hover:bg-accent disabled:cursor-default disabled:opacity-40"
      >
        <Icon name="play" size={12} />
        Play all
      </button>

      <div className="ml-auto flex flex-wrap items-center gap-[10px] max-[900px]:ml-0 max-[900px]:w-full">
        <span className="font-meta text-[9px] tracking-[0.2em] text-muted uppercase max-[900px]:hidden">
          Sort
        </span>
        <div className="no-bar flex gap-[2px] max-[900px]:order-3 max-[900px]:w-full max-[900px]:overflow-x-auto max-[900px]:pt-[6px]">
          {SORTS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSort(key)}
              className={`cursor-pointer border-b px-3 py-[7px] font-meta text-[10px] tracking-[0.16em] whitespace-nowrap uppercase transition-colors duration-150 ${
                sort === key
                  ? 'border-accent text-ink'
                  : 'border-transparent text-muted hover:text-ink-2'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function GroupIndex({
  groups,
  onJump,
}: {
  groups: { key: string | null; works: LibraryWork[] }[];
  /** Draws every group, so there is one to jump to. */
  onJump: () => void;
}) {
  const jump = (key: string) => {
    onJump();
    // Straight there: gliding past undrawn cards draws them, which moves the group further away.
    // Arriving draws the few just above it over the next frames, so keep landing through those.
    const group = document.getElementById(`g-${slug(key)}`);
    const land = (framesLeft: number) => {
      group?.scrollIntoView();
      if (framesLeft > 0) requestAnimationFrame(() => land(framesLeft - 1));
    };
    land(10);
  };

  // Scores of composers would push the library itself off a desktop screen: two rows, then ask.
  const [all, setAll] = useState(false);
  const folded = !all && groups.length > 24;

  return (
    <nav
      className={`no-bar relative flex flex-wrap gap-[6px] pt-[14px] pb-1 max-[900px]:flex-nowrap max-[900px]:overflow-x-auto max-[900px]:pt-[10px] max-[900px]:[mask-image:linear-gradient(to_right,black_85%,transparent)] ${
        folded ? 'min-[901px]:max-h-[86px] min-[901px]:overflow-hidden min-[901px]:pr-[76px]' : ''
      }`}
    >
      {folded && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="absolute right-0 bottom-1 hidden cursor-pointer rounded-[2px] border border-ink-2 bg-paper px-[10px] py-[5px] font-display text-[13px] text-ink shadow-[-14px_0_10px_var(--paper)] hover:bg-paper-2 min-[901px]:block"
        >
          All {groups.length} ↓
        </button>
      )}
      {groups.map((g) =>
        g.key ? (
          <button
            key={g.key}
            type="button"
            onClick={() => jump(g.key!)}
            className="inline-flex shrink-0 cursor-pointer items-baseline gap-[6px] rounded-[2px] border border-rule px-[10px] py-[5px] font-display text-[13px] whitespace-nowrap text-ink-2 transition-colors duration-150 hover:border-ink-2 hover:bg-paper-2 hover:text-ink"
          >
            {g.key}
            <span className="font-meta text-[9px] text-muted tabular-nums">{g.works.length}</span>
          </button>
        ) : null,
      )}
    </nav>
  );
}
