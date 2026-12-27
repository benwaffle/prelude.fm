import type { ReactNode } from 'react';
import Link from 'next/link';
import { creditedAs, unnamedMovementNote, type LibraryWork, type Movement } from '@/lib/prelude';
import { GAP_REASONS } from '@/lib/gap-reasons';

// A field MusicBrainz has not filled: labelled, because a blank reads as "nothing to say" rather
// than "nobody has said it yet".
export function Missing({
  children,
  className = 'text-muted',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`font-meta text-[0.62em] font-normal tracking-[0.14em] uppercase ${className}`}
    >
      no {children} in MusicBrainz
    </span>
  );
}

// "RV 484", "op. 8", "no. 4": a number stays on the line of the word that names it.
const unbroken = (title: string) => title.replace(/(\b\p{L}{1,4}\.?) (?=\d)/gu, '$1\u00a0');

export function WorkTitle({ work }: { work: Pick<LibraryWork, 'title' | 'nickname'> }) {
  return (
    <>
      {work.title ? unbroken(work.title) : <Missing>title</Missing>}
      {work.nickname && (
        <>
          , <span className="text-accent italic">“{work.nickname}”</span>
        </>
      )}
    </>
  );
}

export function MovementName({
  movement,
  className,
  name = movement.name,
  tag = true,
}: {
  movement: Pick<Movement, 'name' | 'unnamed'>;
  className?: string;
  name?: string;
  /** False where the list itself says which rows are Spotify's titles. */
  tag?: boolean;
}) {
  return (
    <>
      <span className={className}>{name}</span>
      {tag && movement.unnamed && (
        <span
          title={unnamedMovementNote(movement)}
          className="ml-[9px] shrink-0 align-middle font-meta text-[8px] tracking-[0.18em] uppercase not-italic opacity-70"
        >
          unparsed
        </span>
      )}
    </>
  );
}

// What we don't know about a card, in one line under it; the reasons open on a click, since five of
// them outweigh the title.
export function GapNotes({ work }: { work: Pick<LibraryWork, 'gaps' | 'ownLink' | 'unmatched'> }) {
  const reasons = [
    ...(work.unmatched ? ['Spotify album, not on MusicBrainz yet'] : []),
    ...(work.ownLink
      ? [`Work matched by prelude.fm, not MusicBrainz (${work.ownLink} confidence)`]
      : []),
    ...work.gaps.map((code) => GAP_REASONS[code]),
  ];
  if (reasons.length === 0) return null;
  return (
    <details
      title={work.gaps.join(', ')}
      className="group/gaps font-display text-[13px] leading-snug text-muted italic max-[900px]:text-[12.5px]"
    >
      <summary className="inline-block cursor-pointer list-none hover:text-ink-2 [&::-webkit-details-marker]:hidden">
        {work.unmatched
          ? 'not on MusicBrainz yet'
          : work.ownLink
            ? 'matched by prelude.fm'
            : `${work.gaps.length} gap${work.gaps.length !== 1 ? 's' : ''} in the data`}
        <span className="ml-[5px] inline-block transition-transform group-open/gaps:rotate-90">
          ›
        </span>
      </summary>
      <ul className="m-0 mt-[3px] list-none p-0">
        {reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
    </details>
  );
}

export function WorkCredit({
  work,
  href,
  onNavigate,
}: {
  work: Pick<LibraryWork, 'composerFull' | 'traditional' | 'title' | 'nickname'>;
  href?: string;
  onNavigate?: () => void;
}) {
  const title = work.title ?? <Missing className="">title</Missing>;
  return (
    <>
      {(work.composerFull && creditedAs(work.composerFull, work.traditional)) ?? (
        <Missing className="">composer</Missing>
      )}
      {' · '}
      {href ? (
        <Link
          href={href}
          onClick={onNavigate}
          className="border-b border-transparent no-underline transition-colors duration-150 hover:border-current"
        >
          <i>{title}</i>
        </Link>
      ) : (
        <i>{title}</i>
      )}
      {work.nickname && <> “{work.nickname}”</>}
    </>
  );
}
