'use client';

import Link from 'next/link';
import { memo, useState, type ReactNode } from 'react';
import { Icon } from '../Icon';
import { creditedAs, workHref, type LibraryWork, type Movement } from '@/lib/prelude';
import { AddToQueueButton } from '../queue/AddToQueueButton';
import { CoverArt, WorkPlate } from '../work/CoverArt';
import { MovementList } from '../work/MovementList';
import { GapNotes, Missing, WorkTitle } from '../work/WorkText';

const CAP = 8;
const MORE =
  'mt-[9px] inline-block cursor-pointer border-b border-transparent font-meta text-[10px] tracking-[0.14em] text-muted uppercase no-underline transition-colors duration-150 hover:border-muted';

interface WorkCardProps {
  work: LibraryWork;
  playingTrackId: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onPlayMovement: (work: LibraryWork, movement: Movement) => void;
  onPlayWork: (work: LibraryWork) => void;
  onToggleLike: (trackId: string) => void;
  /** Under a composer's heading the card needn't name the composer again. */
  underComposer?: boolean;
}

// Memoised: the library holds over a thousand cards and the player changes state several times a
// track.
export const WorkCard = memo(function WorkCard({
  work,
  playingTrackId,
  selectedId,
  onSelect,
  onPlayMovement,
  onPlayWork,
  onToggleLike,
  underComposer = false,
}: WorkCardProps) {
  const [expanded, setExpanded] = useState(false);
  // What the recording lacks is counted in one line under the list; the work page lists it.
  const here = work.movements.filter((m) => !m.missing);
  const absent = work.movements.length - here.length;
  // The library is what was liked: a card shows those movements, and the rest on a click.
  const liked = here.filter((m) => m.liked);
  const shown = expanded ? here : liked.length > 0 ? liked.slice(0, CAP) : here.slice(0, CAP);
  const extra = here.length - shown.length;
  // A card with a row or two doesn't need a cover as tall as a Mass's.
  const short = shown.length <= 5;
  // An album card has no MusicBrainz work, so no page to open.
  const href = work.unmatched ? null : workHref(work);
  const linked = (className: string, children: ReactNode, label?: string) =>
    href ? (
      <Link prefetch={false} href={href} aria-label={label} className={className}>
        {children}
      </Link>
    ) : (
      <span className={className}>{children}</span>
    );
  const selectedPrefix = `${work.id}-`;
  const selectedN = selectedId?.startsWith(selectedPrefix)
    ? Number(selectedId.slice(selectedPrefix.length))
    : null;

  return (
    // content-visibility skips layout and paint off screen across 1000+ cards; the negative margin
    // keeps the cover's shadow unclipped.
    <div className="-mx-6 px-6 [contain-intrinsic-size:auto_220px] [content-visibility:auto] max-[900px]:-mx-4 max-[900px]:px-4">
      <div
        className={`group relative grid ${short ? 'grid-cols-[84px_minmax(0,1fr)_minmax(380px,44%)]' : 'grid-cols-[148px_minmax(0,1fr)_minmax(380px,44%)]'} gap-[22px] border-b border-rule py-[14px] max-[900px]:grid-cols-[76px_minmax(0,1fr)] max-[900px]:gap-[14px] max-[900px]:pt-5 max-[900px]:pb-4`}
      >
        {linked(
          'relative block self-start no-underline',
          <span className="relative block aspect-square overflow-hidden shadow-soft">
            <CoverArt
              src={work.cover}
              alt={work.album}
              className="block h-full w-full object-cover transition-transform duration-[600ms] ease-[cubic-bezier(.2,.7,.2,1)] group-hover:scale-[1.03]"
            >
              <WorkPlate work={work} size="card" />
            </CoverArt>
            <span className="pointer-events-none absolute inset-0 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.14)]" />
          </span>,
          `${work.title ?? 'Untitled in MusicBrainz'} — recording detail`,
        )}

        <div className="flex min-w-0 flex-col pt-[2px]">
          <div className="flex min-h-[14px] items-baseline gap-[9px] text-ink-2 max-[900px]:flex-wrap max-[900px]:gap-x-2 max-[900px]:gap-y-[3px]">
            {work.unmatched && (
              <span className="font-meta text-[9px] tracking-[0.2em] text-muted uppercase">
                Album
              </span>
            )}
            {!(underComposer && work.composer) && (
              <>
                {work.era && (
                  <span className="font-meta text-[9px] tracking-[0.2em] text-muted uppercase">
                    {work.era}
                  </span>
                )}
                <Link
                  prefetch={false}
                  href="/catalog"
                  className="border-b border-transparent font-display text-[15px] font-bold no-underline transition-colors duration-150 hover:border-muted"
                >
                  {/* An album not on MusicBrainz says so beside it; its composer isn't a second gap. */}
                  {(work.composer && creditedAs(work.composer, work.traditional)) ??
                    (work.unmatched ? null : <Missing>composer</Missing>)}
                </Link>
                {work.years && (
                  <span className="font-meta text-[10px] text-muted">{work.years}</span>
                )}
              </>
            )}
          </div>

          <h2 className="mt-1 flex items-baseline gap-[9px] font-display text-[23px] leading-[1.12] font-medium max-[900px]:text-[19px]">
            <button
              type="button"
              title={`Play ${work.title ?? 'this recording'}`}
              onClick={() => onPlayWork(work)}
              className="flex h-[26px] w-[26px] shrink-0 cursor-pointer items-center justify-center self-center rounded-full border border-muted/60 text-ink-2 max-[900px]:absolute max-[900px]:top-[52px] max-[900px]:left-[40px] max-[900px]:h-8 max-[900px]:w-8 max-[900px]:border-ink-2/30 max-[900px]:bg-paper max-[900px]:shadow-soft transition duration-150 ease-out active:scale-95 group-hover:border-muted group-hover:text-ink-2 hover:border-ink hover:bg-ink hover:text-paper focus-visible:border-ink focus-visible:bg-ink focus-visible:text-paper"
            >
              <span className="ml-px">
                <Icon name="play" size={11} />
              </span>
            </button>
            {linked(
              'border-b border-transparent no-underline transition-colors duration-150 hover:border-rule',
              <WorkTitle work={work} />,
            )}
            <AddToQueueButton
              work={work}
              compact
              className="-my-2 ml-auto self-center py-2 pl-2 text-muted hover:text-ink"
            />
          </h2>

          <div className="mt-[7px] flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-2 max-[900px]:mt-[6px] max-[900px]:text-[12px]">
            {(work.performer || !work.unmatched) && (
              <span>
                {work.performer ?? (
                  <span className="font-display text-[13px] text-muted italic">
                    performer not recorded
                  </span>
                )}
                {work.ensemble && <span className="text-muted italic"> · {work.ensemble}</span>}
              </span>
            )}
            {work.catalog && !work.title?.includes(work.catalog) && (
              <span className="font-meta text-[10px] tracking-[0.14em] uppercase">
                {work.catalog}
              </span>
            )}
            {work.year && (
              <span className="font-display text-[13px] text-muted italic">{work.year}</span>
            )}
          </div>
          <div className="mt-[5px] empty:hidden">
            <GapNotes work={work} />
          </div>
        </div>

        <div className="flex min-w-0 flex-col border-l border-rule pl-[18px] max-[900px]:col-span-full max-[900px]:-mt-1 max-[900px]:border-l-0 max-[900px]:pl-0">
          <MovementList
            variant="card"
            movements={shown}
            workTitle={work.title}
            sectionHeadings={work.unmatched}
            playingTrackId={playingTrackId}
            selectedN={selectedN}
            onSelect={(m) => onSelect(`${selectedPrefix}${m.n}`)}
            onPlay={(m) => onPlayMovement(work, m)}
            onToggleLike={onToggleLike}
          >
            {extra > 0 && (
              <button type="button" onClick={() => setExpanded(true)} className={MORE}>
                + {extra} other {work.unmatched ? 'track' : 'movement'}
                {extra !== 1 ? 's' : ''}
              </button>
            )}
            {absent > 0 && (
              <div className="mt-[6px] font-display text-[12.5px] text-muted italic">
                {absent} more movement{absent !== 1 ? 's' : ''} of the work, not on this recording
              </div>
            )}
          </MovementList>
        </div>
      </div>
    </div>
  );
});
