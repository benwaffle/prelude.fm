'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { preconnect } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
import { authClient } from '@/lib/auth-client';
import { SpotifyPlayerProvider } from '@/lib/spotify-player-context';
import { LibraryProvider } from '@/lib/library-context';
import { readViewer, type Viewer } from '@/lib/viewer';
import { PreludeNav } from './PreludeNav';
import { PlayerBar } from './PlayerBar';
import { MobileTabs } from './MobileTabs';

// The token we get may be minutes from expiry, so renew from its own expiry time. Checking every
// minute (rather than one long timer) catches up after the device sleeps or throttles the tab.
const TOKEN_RENEW_BEFORE_MS = 5 * 60 * 1000;
const TOKEN_CHECK_INTERVAL_MS = 60 * 1000;

interface NavSearch {
  query: string;
  setQuery: (value: string) => void;
  /** The library or catalogue page a work page was opened from, to go back to. */
  listHref: string;
}

const NavSearchContext = createContext<NavSearch>({
  query: '',
  setQuery: () => {},
  listHref: '/',
});

export function useNavSearch(): NavSearch {
  return useContext(NavSearchContext);
}

const ViewerIsAdminContext = createContext(false);

/** False until the server says so. */
export function useViewerIsAdmin(): boolean {
  return useContext(ViewerIsAdminContext);
}

// Who was signed in here last, so their library opens at once from this device's own copy while
// the server confirms it. Only an id: the session itself stays in its cookie.
const LAST_USER_KEY = 'prelude:last-user';
const noSubscription = () => () => {};

function lastUserId(): string | null {
  try {
    return localStorage.getItem(LAST_USER_KEY);
  } catch {
    return null;
  }
}

function rememberUser(userId: string | null) {
  try {
    if (userId) localStorage.setItem(LAST_USER_KEY, userId);
    else localStorage.removeItem(LAST_USER_KEY);
  } catch {
    // Storage is blocked: the next visit just waits for the server.
  }
}

interface AppShellProps {
  children: ReactNode;
}

// A work page belongs to whichever list it was opened from.
function sectionFor(place: string): {
  current: 'library' | 'catalogue';
  placeholder: string;
} {
  return place.startsWith('/catalog')
    ? { current: 'catalogue', placeholder: 'Composer, work, catalogue no.…' }
    : { current: 'library', placeholder: 'Search your library…' };
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const onWorkPage = pathname.startsWith('/work');
  // Where the reader last was in a list, noted as they click away from it: the catalogue keeps
  // its place in the query string, which a pathname doesn't show.
  const [listHref, setListHref] = useState('/');
  useEffect(() => {
    const note = () => {
      const { pathname: path, search } = window.location;
      if (!path.startsWith('/work')) setListHref(path + search);
    };
    document.addEventListener('click', note, true);
    return () => document.removeEventListener('click', note, true);
  }, []);
  const { current, placeholder } = sectionFor(onWorkPage ? listHref : pathname);
  const remembered = useSyncExternalStore(noSubscription, lastUserId, () => null);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // Searching from a work page searches the list it came from.
  const search = useCallback(
    (value: string) => {
      setQuery(value);
      if (onWorkPage && value) router.push(current === 'catalogue' ? '/catalog' : '/');
    },
    [onWorkPage, current, router],
  );
  const navSearch = useMemo(
    () => ({ query, setQuery: search, listHref }),
    [query, search, listHref],
  );

  // The search box empties when crossing between library and catalogue; within a section it keeps
  // what you typed.
  const [searchedSection, setSearchedSection] = useState(current);
  if (searchedSection !== current) {
    setSearchedSection(current);
    setQuery('');
  }

  useEffect(() => {
    let cancelled = false;
    let expiresAt = 0;
    let inFlight = false;

    const refresh = () => {
      if (inFlight || Date.now() < expiresAt - TOKEN_RENEW_BEFORE_MS) return;
      inFlight = true;
      readViewer()
        .then((next) => {
          if (cancelled) return;
          // A session that ends mid-visit leaves what is playing alone; the next visit signs in.
          if (expiresAt !== 0 && !next.user) return;
          if (!next.user) {
            expiresAt = Infinity;
            rememberUser(null);
          } else {
            rememberUser(next.user.id);
            if (!next.spotify || 'error' in next.spotify) {
              throw new Error(next.spotify?.error ?? 'No Spotify access token');
            }
            expiresAt = next.spotify.expiresAt;
            setAccessToken(next.spotify.accessToken);
          }
          setViewer(next);
          setTokenError(null);
        })
        .catch((err) => {
          console.error('Error reading the session:', err);
          // Only the first token blocks the app; a failed renewal is retried on the next check.
          if (!cancelled && expiresAt === 0) {
            setTokenError(err instanceof Error ? err.message : 'Unknown error');
          }
        })
        .finally(() => {
          inFlight = false;
        });
    };

    refresh();
    const interval = setInterval(refresh, TOKEN_CHECK_INTERVAL_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  // The player is a slim line until something plays, and phones add the tabs under it: pages
  // leave exactly the room it takes.
  const measureBottom = useCallback((bar: HTMLDivElement | null) => {
    if (!bar) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() =>
      root.style.setProperty('--player-h', `${bar.offsetHeight}px`),
    );
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--player-h');
    };
  }, []);

  preconnect('https://i.scdn.co');
  preconnect('https://api.spotify.com', { crossOrigin: 'anonymous' });

  if (tokenError) {
    return (
      <Interlude>
        Spotify wouldn’t issue a token ({tokenError}).{' '}
        <button
          type="button"
          onClick={() => authClient.signIn.social({ provider: 'spotify', callbackURL: '/' })}
          className="cursor-pointer border-b border-rule text-ink hover:border-ink"
        >
          Sign in again
        </button>
        .
      </Interlude>
    );
  }

  if (viewer && !viewer.user) return <SignIn />;

  // Showing sign-in before the server answers would flash it at signed-in users.
  const userId = viewer?.user?.id ?? remembered;
  if (!userId) return <Interlude>Opening the hall…</Interlude>;

  return (
    <SpotifyPlayerProvider accessToken={accessToken}>
      <LibraryProvider key={userId} accessToken={accessToken} userId={userId}>
        <ViewerIsAdminContext.Provider value={viewer?.isAdmin ?? false}>
          <NavSearchContext.Provider value={navSearch}>
            <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
              <div className="absolute -top-[30%] -right-[15%] h-[80vw] w-[80vw] opacity-55 blur-[20px] transition-[background] duration-700 [background:radial-gradient(closest-side,var(--room),transparent_70%)]" />
            </div>
            <PreludeNav
              current={current}
              query={query}
              setQuery={search}
              placeholder={placeholder}
            />
            <div className="relative z-[1] min-h-screen">{children}</div>
            <div ref={measureBottom} className="fixed inset-x-0 bottom-0 z-10">
              <PlayerBar />
              <MobileTabs current={current} />
            </div>
          </NavSearchContext.Provider>
        </ViewerIsAdminContext.Provider>
      </LibraryProvider>
    </SpotifyPlayerProvider>
  );
}

function Interlude({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-paper px-6">
      <p className="max-w-[46ch] text-center font-display text-lg text-muted italic">{children}</p>
    </div>
  );
}

function SignIn() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-7 bg-paper px-6">
      <div className="flex items-baseline gap-2">
        <span className="font-display text-5xl leading-none font-medium tracking-[-0.01em] italic">
          prelude<span className="text-accent">.</span>fm
        </span>
      </div>
      <p className="max-w-[38ch] text-center font-display text-lg text-muted italic">
        Your liked movements, gathered back into the works they belong to.
      </p>
      <button
        type="button"
        onClick={() => authClient.signIn.social({ provider: 'spotify', callbackURL: '/' })}
        className="cursor-pointer rounded-[2px] bg-ink px-6 py-3 font-meta text-[11px] tracking-[0.2em] text-paper uppercase transition-colors duration-150 hover:bg-accent"
      >
        Sign in with Spotify
      </button>
    </div>
  );
}
