'use client';

import { Fragment, useRef, type CSSProperties, type ReactNode } from 'react';
import { numeralPrefix, type Movement } from '@/lib/prelude';
import { Icon, Waveform } from '../Icon';
import { MovementName } from './WorkText';

// Every variant shows a movement the recording lacks as greyed, struck through and inert, so a
// partial recording reads as partial.
export type MovementListProps =
  | {
      variant: 'card';
      movements: Movement[];
      workTitle: string | null;
      /** Head each run of tracks with the section their titles share (album cards). */
      sectionHeadings?: boolean;
      playingTrackId: string | null;
      selectedN: number | null;
      onSelect: (movement: Movement) => void;
      onPlay: (movement: Movement) => void;
      onToggleLike: (trackId: string) => void;
      /** Notes under the list, set on the same edge as the names. */
      children?: ReactNode;
    }
  | {
      variant: 'programme';
      movements: Movement[];
      playingTrackId: string | null;
      onPlay: (movement: Movement) => void;
      onToggleLike: (trackId: string) => void;
    }
  | {
      variant: 'summary';
      movements: Pick<Movement, 'roman' | 'name' | 'unnamed' | 'duration' | 'missing'>[];
    }
  | {
      variant: 'sheet';
      movements: Movement[];
      playingTrackId: string | null;
      isPaused: boolean;
      onPlay: (movement: Movement) => void;
    };

const NOT_ON_RECORDING = "This recording doesn't include this movement";

// One track can play several parts ("III–IV."): the numeral column fits the longest numeral, so
// no numeral wraps and every row of the list stays aligned. A list with no numerals has no column.
const NUMERAL = '[--numeral:var(--numeral-wide)] max-[900px]:[--numeral:var(--numeral-narrow)]';

function numeralColumn(
  movements: Pick<Movement, 'roman'>[],
  minPx: number,
  fontPx: number,
  /** Keep the column even with no numerals, so every list on a page shares one edge. */
  always = false,
): CSSProperties {
  const longest = Math.max(0, ...movements.map((m) => numeralPrefix(m.roman).length));
  const fitted = longest ? Math.max(minPx, Math.ceil(longest * fontPx * 0.5)) : 0;
  return {
    '--numeral-wide': `${always ? Math.max(minPx, fitted) : fitted}px`,
    // A phone has no width to spare for an empty gutter.
    '--numeral-narrow': `${fitted}px`,
  } as CSSProperties;
}

// Spotify titles an oratorio's tracks "Pt. 1: Aria. …". Where we have only those titles, the part
// they all name heads them once instead of opening every row. A matched movement that sits between
// two tracks of a part, in album order, stays under that part's heading.
function underSpotifyHeadings(movements: Movement[], inAlbumOrder = true): Movement[] {
  const parts = movements.map((m) =>
    m.unnamed && !m.section && !m.missing && m.name.includes(': ')
      ? m.name.slice(0, m.name.indexOf(': '))
      : null,
  );
  const shared = (part: string | null) =>
    part !== null && parts.filter((other) => other === part).length > 1 ? part : null;
  return movements.map((m, i) => {
    const between =
      inAlbumOrder && !m.section && !m.roman && parts[i - 1] === parts[i + 1]
        ? (parts[i - 1] ?? null)
        : null;
    const section = shared(parts[i] ?? between);
    return section ? { ...m, section } : m;
  });
}

export function MovementList(props: MovementListProps) {
  switch (props.variant) {
    case 'card': {
      // A card lists liked movements only, so its neighbours say nothing about album order.
      const rows = underSpotifyHeadings(props.movements, false);
      return (
        <div className={`contents ${NUMERAL}`} style={numeralColumn(props.movements, 34, 13, true)}>
          {rows.map((m, i) => (
            <Fragment key={m.n}>
              {(props.sectionHeadings || !props.movements[i].section) &&
                m.section &&
                m.section !== rows[i - 1]?.section && (
                  <div className="truncate pt-[6px] pb-[1px] pl-[calc(12px+var(--numeral))] hover:whitespace-normal font-display text-[13px] text-muted italic">
                    {m.section}
                  </div>
                )}
              <CardRow
                movement={props.movements[i]}
                name={
                  m.section && m.name.startsWith(`${m.section}: `)
                    ? m.name.slice(m.section.length + 2)
                    : m.name
                }
                // A scene under an act carries the act's numeral: once is enough.
                repeated={m.roman !== '' && m.roman === props.movements[i - 1]?.roman}
                list={props}
              />
            </Fragment>
          ))}
          <div className="flex flex-col items-start pl-[calc(12px+var(--numeral))]">
            {props.children}
          </div>
        </div>
      );
    }
    case 'programme': {
      const programme = underSpotifyHeadings(props.movements);
      const unmatched = programme.filter((m) => m.unnamed && !m.missing).length;
      return (
        <ol
          className={`m-0 flex list-none flex-col border-y border-rule p-0 ${NUMERAL}`}
          style={numeralColumn(props.movements, 36, 22)}
        >
          {unmatched > 0 && (
            <li className="pt-[10px] pb-[2px] font-display text-[14px] text-muted italic">
              {unmatched === programme.length
                ? 'None of these tracks is matched to a movement yet'
                : `${unmatched} of these ${programme.length} tracks, in lighter type, ${unmatched === 1 ? 'is' : 'are'} not matched to a movement yet`}
              : {unmatched === 1 ? 'it shows' : 'they show'} Spotify’s own track title
              {unmatched === 1 ? '' : 's'}, in album order.
            </li>
          )}
          {programme.map((m, i) => {
            const previous = programme[i - 1];
            // The section's own track ("V. Sanctus") already heads its sub-parts.
            const opensSection =
              m.section &&
              previous?.section !== m.section &&
              // A heading taken from Spotify's titles has no track of its own to stand in for it.
              (!props.movements[i].section ||
                !(previous && !previous.section && previous.position === m.position));
            return (
              <Fragment key={m.n}>
                {opensSection && <SectionHeading movement={m} />}
                <ProgrammeRow movement={m} list={props} />
              </Fragment>
            );
          })}
        </ol>
      );
    }
    case 'summary':
      return (
        <div className={`contents ${NUMERAL}`} style={numeralColumn(props.movements, 26, 12, true)}>
          {props.movements.map((m, i) => (
            <div
              key={i}
              title={m.missing ? NOT_ON_RECORDING : undefined}
              className={`grid grid-cols-[var(--numeral)_1fr_auto] items-baseline gap-[10px] py-[3px] ${
                m.missing ? 'opacity-40' : ''
              }`}
            >
              <span className="whitespace-nowrap text-right font-display text-[12px] text-muted italic">
                {m.roman !== '' && m.roman === props.movements[i - 1]?.roman
                  ? ''
                  : numeralPrefix(m.roman)}
              </span>
              <span
                className={`flex min-w-0 items-baseline font-display text-[13px] leading-[1.25] ${
                  m.missing ? 'text-muted line-through decoration-rule' : ''
                }`}
              >
                <MovementName movement={m} className="truncate" />
              </span>
              <span className="font-meta text-[10.5px] text-muted tabular-nums">
                {m.duration ?? '—'}
              </span>
            </div>
          ))}
        </div>
      );
    case 'sheet':
      return (
        <ol
          className={`m-0 list-none border-t border-white/15 p-0 ${NUMERAL}`}
          style={numeralColumn(props.movements, 30, 14)}
        >
          {props.movements.map((m) => {
            const current = m.trackId !== null && m.trackId === props.playingTrackId;
            return (
              <li key={m.n} aria-current={current} className="border-b border-white/15">
                <button
                  type="button"
                  onClick={() => props.onPlay(m)}
                  className="grid w-full cursor-pointer grid-cols-[var(--numeral)_minmax(0,1fr)_auto] items-baseline gap-3 py-3 text-left"
                >
                  <span className="whitespace-nowrap text-right font-display text-[14px] italic opacity-70">
                    {numeralPrefix(m.roman)}
                  </span>
                  <span
                    className={`flex min-w-0 items-baseline gap-2 font-display text-[16px] ${current ? '' : 'opacity-80'}`}
                  >
                    <MovementName movement={m} className="truncate" />
                    {current && !props.isPaused && <Waveform />}
                  </span>
                  <span className="font-meta text-[11px] tabular-nums opacity-65">
                    {m.liked && <span className="mr-2">♥</span>}
                    {m.duration}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      );
  }
}

function LikeButton({
  movement,
  onToggleLike,
  size,
  className,
}: {
  movement: Movement;
  onToggleLike: (trackId: string) => void;
  size: number;
  className: string;
}) {
  return (
    <button
      type="button"
      title={movement.liked ? 'Remove from liked' : 'Like this movement'}
      onClick={(e) => {
        e.stopPropagation();
        if (movement.trackId) onToggleLike(movement.trackId);
      }}
      className={className}
    >
      <Icon name={movement.liked ? 'heartFill' : 'heartOutline'} size={size} />
    </button>
  );
}

function CardRow({
  movement,
  name,
  repeated,
  list,
}: {
  movement: Movement;
  /** The name without the part a heading above already gives. */
  name: string;
  repeated: boolean;
  list: Extract<MovementListProps, { variant: 'card' }>;
}) {
  const liked = movement.liked;
  const tappedRef = useRef(false);

  const isPlaying = movement.trackId !== null && list.playingTrackId === movement.trackId;
  const play = () => list.onPlay(movement);
  return (
    <div
      role="button"
      tabIndex={0}
      title={`${movement.name} — double-click to play`}
      // A finger has no double-click worth asking for: a tap plays.
      onPointerDown={(e) => {
        tappedRef.current = e.pointerType !== 'mouse';
      }}
      onClick={() => (tappedRef.current ? play() : list.onSelect(movement))}
      onDoubleClick={play}
      onKeyDown={(e) => {
        if (e.key === 'Enter') play();
      }}
      className={`group/row relative grid cursor-pointer grid-cols-[var(--numeral)_minmax(0,1fr)_auto_15px] items-baseline gap-3 rounded-[2px] py-[3px] select-none hover:bg-paper-2 max-[900px]:py-[9px] focus-visible:outline focus-visible:-outline-offset-1 focus-visible:outline-ink-2 ${
        list.selectedN === movement.n ? 'bg-paper-2' : ''
      }`}
    >
      <span
        className={`whitespace-nowrap text-right font-display text-[13px] ${
          liked ? 'font-bold text-accent not-italic' : 'text-muted italic'
        }`}
      >
        {repeated ? '' : numeralPrefix(movement.roman)}
      </span>

      <div
        className={`flex min-w-0 items-baseline font-display text-[14px] leading-[1.3] ${
          isPlaying ? 'text-accent' : liked ? 'font-medium text-ink' : 'text-ink-2'
        }`}
      >
        <MovementName movement={movement} name={name} className="line-clamp-2" />
        {isPlaying && (
          <span className="ml-[9px]">
            <Waveform />
          </span>
        )}
      </div>

      <span
        className={`font-meta text-[10.5px] tabular-nums ${liked ? 'text-ink-2' : 'text-muted'}`}
      >
        {movement.duration}
      </span>
      <LikeButton
        movement={movement}
        onToggleLike={list.onToggleLike}
        size={11}
        className={`flex w-4 translate-y-px cursor-pointer items-center justify-end transition-all duration-150 before:absolute before:-inset-3 before:content-[''] relative ${
          liked
            ? 'text-accent hover:scale-110 active:scale-95'
            : 'text-muted/50 group-hover:text-muted hover:text-muted active:scale-95'
        }`}
      />
      <span className="sr-only">{list.workTitle ?? 'Untitled in MusicBrainz'}</span>
    </div>
  );
}

function SectionHeading({ movement: m }: { movement: Movement }) {
  return (
    <li className="grid grid-cols-[var(--numeral)_1fr] items-baseline gap-4 pt-[14px] pb-[2px]">
      <span className="whitespace-nowrap text-right font-display text-[22px] text-muted italic">
        {numeralPrefix(m.roman)}
      </span>
      <span className="font-display text-[20px] max-[900px]:text-[17px] font-medium">
        {m.section}
      </span>
    </li>
  );
}

function ProgrammeRow({
  movement: m,
  list,
}: {
  movement: Movement;
  list: Extract<MovementListProps, { variant: 'programme' }>;
}) {
  // A part of the work this recording lacks: shown, but inert so it can't be mistaken for playable.
  if (m.missing) {
    return (
      <li className="relative">
        <div
          title={NOT_ON_RECORDING}
          className="grid w-full grid-cols-[var(--numeral)_1fr_auto_auto] items-baseline gap-4 py-[10px] text-left opacity-40 select-none"
        >
          <span className="whitespace-nowrap text-right font-display text-[22px] text-muted italic">
            {numeralPrefix(m.roman)}
          </span>
          <span className="font-display text-[20px] max-[900px]:text-[17px] font-medium text-muted">
            <MovementName movement={m} className="line-through decoration-rule" />
          </span>
          <span className="font-meta text-[12px] text-muted tabular-nums">—</span>
          <span
            aria-label="Not on this recording"
            className="font-meta text-[8px] tracking-[0.18em] text-muted uppercase"
          >
            not here
          </span>
        </div>
      </li>
    );
  }

  const playing = m.trackId !== null && list.playingTrackId === m.trackId;
  return (
    <li className="relative">
      {playing && (
        <span className="absolute top-1/2 -left-3 h-1 w-1 -translate-y-1/2 rounded-full bg-accent" />
      )}
      <div className="grid w-full grid-cols-[var(--numeral)_1fr_auto_auto] items-baseline gap-4 py-[10px] text-left hover:bg-paper-2">
        <button
          type="button"
          onClick={() => list.onPlay(m)}
          className={`cursor-pointer whitespace-nowrap text-right font-display text-[22px] ${
            playing ? 'font-bold text-accent not-italic' : 'text-muted italic'
          }`}
        >
          {m.section ? '' : numeralPrefix(m.roman)}
        </button>
        <button
          type="button"
          onClick={() => list.onPlay(m)}
          className={`cursor-pointer text-left font-display text-[20px] max-[900px]:text-[17px] ${
            playing ? 'text-accent' : m.unnamed ? 'text-ink-2' : ''
          } ${m.unnamed ? '' : 'font-semibold'} ${m.section ? 'pl-5' : ''}`}
        >
          {/* The section heads its parts, so "Sequenz: a. Dies irae" reads "a. Dies irae" under it. */}
          <MovementName
            movement={m}
            // The note above the list says which rows are Spotify's titles: they are the lighter ones.
            tag={false}
            name={
              m.section && m.name.startsWith(`${m.section}: `)
                ? m.name.slice(m.section.length + 2)
                : m.name
            }
          />
          {playing && <Waveform bars={5} className="ml-[10px] h-3 align-middle" />}
        </button>
        <span className="font-meta text-[12px] text-muted tabular-nums">{m.duration}</span>
        <LikeButton
          movement={m}
          onToggleLike={list.onToggleLike}
          size={12}
          className={`flex cursor-pointer transition-all duration-150 hover:scale-110 active:scale-95 ${
            m.liked ? 'text-accent' : 'text-muted/50 hover:text-muted'
          }`}
        />
      </div>
    </li>
  );
}
