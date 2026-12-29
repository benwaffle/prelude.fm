#!/usr/bin/env python3
"""Plans which albums `pnpm spotify:crawl plan --plan <file>` should read next.

Usage: python3 scripts/plan-crawl.py --db mbdump-classical.sqlite --dump mbdump --cache <dir> [--out plan.json]

Picks greedily, best album first: the popular composers' works we don't hold yet, per track, with
repeat recordings of a work worth little. Compilations, excerpt albums, soundtracks, mostly
non-classical albums and albums the crawl already asked about are left out. Rerun it after a crawl
to plan from what is then held. With --status it only prints how much of each catalogue is held.

Needs the output of `pnpm mb:dump download` and `select`, and in the environment
TURSO_DATABASE_URL and TURSO_AUTH_TOKEN (read only), SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET.
Popularity read from Spotify is kept in --cache (pop.json, albpop.json); it shares the crawl's
daily request quota. Standard library only.
"""
import argparse, base64, heapq, json, math, os, re, sqlite3, sys, time
import urllib.error, urllib.request
from collections import Counter, defaultdict
from pathlib import Path

LIB = Path(__file__).resolve().parent.parent / 'app/lib'
ALBUM_URL = 'https://open.spotify.com/album/'
SOUNDTRACK = re.compile(
    r'soundtrack|motion picture|original score|music from the .*(series|film|movie)|season \d|\bOST\b'
    r'|\bmusic from\b.*\b(film|series|movie)', re.I)
COMPILATION = re.compile(
    r'\b(best of|greatest|essential|hits|favou?rites|most relaxing|100 |50 |25 |collection of'
    r'|classical music for|adagios?\b.*karajan|sampler|highlights)\b', re.I)
# What a work's first, second... recording is worth.
REPEAT = [1, .12, .05, .02, .01]
MAX_DEPTH = 30

started = time.time()
def log(*parts): print(f'{time.time() - started:4.0f}s', *parts, flush=True)


def fetch(url, headers, data=None):
    return json.load(urllib.request.urlopen(urllib.request.Request(url, headers=headers, data=data), timeout=60))


def turso(sql):
    url = os.environ['TURSO_DATABASE_URL'].replace('libsql://', 'https://') + '/v2/pipeline'
    body = {'requests': [{'type': 'execute', 'stmt': {'sql': sql}}, {'type': 'close'}]}
    headers = {'Content-Type': 'application/json', 'Authorization': f"Bearer {os.environ['TURSO_AUTH_TOKEN']}"}
    result = fetch(url, headers, json.dumps(body).encode())['results'][0]
    if result['type'] != 'ok': sys.exit(f'Turso: {result}')
    return [row[0]['value'] for row in result['response']['result']['rows']]


class Spotify:
    """Reads popularity in bulk, keeping every answer, and stops for good on a long Retry-After."""
    def __init__(self):
        self.token = None

    def read(self, kind, ids):
        if self.token is None:
            key = f"{os.environ['SPOTIFY_CLIENT_ID']}:{os.environ['SPOTIFY_CLIENT_SECRET']}"
            self.token = fetch('https://accounts.spotify.com/api/token', {
                'Authorization': 'Basic ' + base64.b64encode(key.encode()).decode(),
                'Content-Type': 'application/x-www-form-urlencoded'}, b'grant_type=client_credentials')['access_token']
        for attempt in range(4):
            try:
                time.sleep(.3)
                return fetch(f'https://api.spotify.com/v1/{kind}?ids=' + ','.join(ids),
                             {'Authorization': 'Bearer ' + self.token})[kind]
            except urllib.error.HTTPError as error:
                wait = int(error.headers.get('retry-after') or 2)
                if error.code < 500 and (error.code != 429 or wait > 30):
                    sys.exit(f'Spotify answered {error.code}, retry after {wait}s. Rerun then; what was read is kept.')
                time.sleep(wait + 1)
        sys.exit('Spotify kept failing. Rerun; what was read is kept.')


def cached(path, missing, read, size):
    """The JSON object at `path`, after filling in the keys in `missing`, `size` at a time."""
    known = json.loads(path.read_text()) if path.exists() else {}
    todo = [key for key in missing if key not in known]
    if todo: log(f'{path.name}: reading {len(todo)} from Spotify')
    try:
        for start in range(0, len(todo), size):
            known.update(read(todo[start:start + size]))
    finally:
        path.write_text(json.dumps(known))
    return known


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--db', required=True, help='SQLite file written by `pnpm mb:dump select`')
    parser.add_argument('--dump', required=True, help='directory written by `pnpm mb:dump download`')
    parser.add_argument('--cache', required=True, help='directory for the popularity files')
    parser.add_argument('--out', default='plan.json')
    parser.add_argument('--limit', type=int, default=4000, help='releases in the plan')
    parser.add_argument('--status', action='store_true', help='print what is held and stop')
    args = parser.parse_args()
    cache = Path(args.cache); cache.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(f'file:{Path(args.db).resolve()}?mode=ro', uri=True)

    # ---- works, and who counts as classical ------------------------------------------------------
    parent, own_composer = {}, {}
    for work, above, by in c.execute('select mbid, parent_mbid, composer_mbid from mb_work'):
        parent[work], own_composer[work] = above, by
    children = defaultdict(list)
    for work, above in parent.items():
        if above in parent: children[above].append(work)
    numbered = {row[0] for row in c.execute('select distinct work_mbid from mb_work_catalogue')}
    name = dict(c.execute('select mbid, name from mb_artist'))

    def composer(work):
        for _ in range(MAX_DEPTH):
            if not work: return None
            if own_composer.get(work): return own_composer[work]
            work = parent.get(work)

    judged = json.loads((LIB / 'classical-judgements.json').read_text())
    listed = json.loads((LIB / 'classical-composers.json').read_text())
    film = set(re.findall(r"mbid: '([0-9a-f-]{36})'", (LIB / 'film-scores.ts').read_text()))
    # As in `select`: a composer is classical when our list has them or a catalogue is mostly theirs.
    sizes, owners = Counter(), defaultdict(Counter)
    for series, work in c.execute('select series_mbid, work_mbid from mb_work_catalogue'):
        sizes[series] += 1; owners[series][composer(work)] += 1
    known = {by for series, of in owners.items() for by, n in of.items() if by and n * 2 > sizes[series]}
    known |= {mbid for mbid, spotify in c.execute('select mbid, spotify_artist_id from mb_artist') if spotify in listed}
    known = {by for by in known - set(judged['composers']['notClassical']) if not name.get(by, '').startswith('[')}
    vouched = known | set(judged['composers']['classical'])
    planned = {by for by in known - film if name.get(by) != 'Ennio Morricone'}
    log(f'{len(parent)} works, {len(planned)} composers to plan for')

    # ---- how classical each release is -----------------------------------------------------------
    def is_classical(work):
        by = None
        for _ in range(MAX_DEPTH):
            if work not in parent: break
            if work in judged['works']['notClassical']: return False
            if work in judged['works']['classical']: return True
            by = by or own_composer.get(work); work = parent[work]
        return by in vouched

    performed, classical = defaultdict(list), {}
    for recording, work in c.execute('select recording_mbid, work_mbid from mb_recording_work'):
        classical[recording] = classical.get(recording, False) or is_classical(work)
        if composer(work) in planned: performed[recording].append(work)
    has_isrc = {row[0] for row in c.execute('select distinct recording_mbid from mb_recording_isrc')}
    tracks, linked_tracks, classical_tracks, findable = defaultdict(list), Counter(), Counter(), set()
    for release, recording in c.execute('select release_mbid, recording_mbid from mb_release_track order by 1, medium, position'):
        tracks[release].append(recording)
        if recording in classical: linked_tracks[release] += 1; classical_tracks[release] += classical[recording]
        if recording in has_isrc: findable.add(release)
    links = defaultdict(set)
    for release, url in c.execute('select release_mbid, url from mb_release_url where ended = 0'):
        if url.startswith(ALBUM_URL) and len(url) == len(ALBUM_URL) + 22: links[release].add(url[-22:])
    credited = defaultdict(set)
    for recording, artist in c.execute('select recording_mbid, artist_mbid from mb_recording_credit'): credited[recording].add(artist)
    title = dict(c.execute('select mbid, title from mb_release'))
    various = set()
    with open(Path(args.dump) / 'release', encoding='utf-8') as rows:
        for row in rows:
            fields = row.split('\t', 4)
            if fields[3] == '1' and fields[1] in tracks: various.add(fields[1])

    # ---- what each release holds: per unit (nearest numbered work, or the root), its smallest parts -
    unit_of, leaves_of = {}, {}
    def unit(work):
        if work not in unit_of:
            at = last = work
            for _ in range(MAX_DEPTH):
                if at not in parent: break
                last = at
                if at in numbered: break
                at = parent[at]
            unit_of[work] = last
        return unit_of[work]

    def leaves(work):
        if work not in leaves_of:
            out, stack, seen = [], [work], set()
            while stack:
                at = stack.pop()
                if at in seen: continue
                seen.add(at)
                inside = [child for child in children.get(at, ()) if unit(child) == unit(work)]
                if inside: stack += inside
                else: out.append(at)
            leaves_of[work] = out
        return leaves_of[work]

    holds = {}
    for release in tracks:
        if release not in findable and release not in links: continue
        units = defaultdict(dict)
        for recording in tracks[release]:
            for work in performed.get(recording, ()):
                for leaf in leaves(work): units[unit(work)].setdefault(leaf, recording)
        if units: holds[release] = units
    log(f'{len(holds)} releases with planned works that Spotify can be asked for')

    # ---- popularity ------------------------------------------------------------------------------
    spotify = Spotify()
    pop_file = cache / 'pop.json'
    if not pop_file.exists():
        top = c.execute('''select w.composer_mbid, a.name, count(distinct rw.recording_mbid) n, a.begin_year, a.spotify_artist_id
            from mb_recording_work rw join mb_work w on w.mbid = rw.work_mbid join mb_artist a on a.mbid = w.composer_mbid
            group by 1 order by n desc limit 1500''').fetchall()
        ids = [row[4] for row in top if row[4]]; found = {}
        for start in range(0, len(ids), 50):
            for artist in spotify.read('artists', ids[start:start + 50]):
                if artist: found[artist['id']] = (artist.get('popularity'), (artist.get('followers') or {}).get('total'))
        pop_file.write_text(json.dumps([(*row[:4], *found.get(row[4], (None, None))) for row in top]))
    popularity = {row[0]: row[4] for row in json.loads(pop_file.read_text()) if row[4]}

    def read_albums(ids):
        return {i: a and [a.get('popularity'), a['album_type'], a['total_tracks'], a['name'], a['tracks']['total']]
                for i, a in zip(ids, spotify.read('albums', ids))}
    wanted = [] if args.status else sorted({album for release in holds for album in links.get(release, ())})
    albums = cached(cache / 'albpop.json', wanted, read_albums, 20)

    def on_spotify(release):
        """The most popular linked Spotify album, as (its details, its ID)."""
        found = [(albums[album], album) for album in links.get(release, ()) if albums.get(album)]
        return max(found, key=lambda album: album[0][0] or 0) if found else None
    album_of = {release: on_spotify(release) for release in holds}

    # ---- which releases to leave out -------------------------------------------------------------
    asked = set(turso('select subject from spotify_crawl')) | set(turso('select spotify_id from spotify_album'))
    def left_out(release):
        album = album_of[release]
        if release in asked or any(link in asked for link in ([album[1]] if album else [])): return 'already read'
        if classical_tracks[release] / max(1, linked_tracks[release]) < .5: return 'mostly not classical'
        if SOUNDTRACK.search(title[release]) or (album and SOUNDTRACK.search(album[0][3])): return 'soundtrack'
        units = holds[release]
        excerpts = sum(len(leaves(work)) > 1 and len(held) < .6 * len(leaves(work)) for work, held in units.items()) / len(units)
        composers = {composer(work) for work in units}
        groups = []  # performers who share a track with anyone are one group
        for artists in {frozenset(credited[recording]) for recording in tracks[release] if credited[recording]}:
            groups = [g for g in groups if not g & artists] + [set(artists).union(*(g for g in groups if g & artists))]
        if album and album[0][1] == 'compilation' and len(composers) >= 3: return 'spotify calls it a compilation'
        if COMPILATION.search(title[release]) and len(composers) > 1: return 'titled as a compilation'
        if len(composers) >= 3 and excerpts >= .4: return 'excerpts'
        if len(composers) >= 3 and len(groups) >= 5: return 'many performers'
        if len(composers) >= 3 and release in various and excerpts >= .2: return 'various artists'
        if excerpts >= .75 and len(units) >= 4: return 'excerpts of one composer'
    why = {release: left_out(release) for release in holds}
    log('left out:', dict(Counter(reason for reason in why.values() if reason)))

    # ---- what is held ----------------------------------------------------------------------------
    have, taken = defaultdict(Counter), set(turso('select distinct recording_mbid from track_recording'))
    for recording in taken:
        for work in performed.get(recording, ()):
            for leaf in leaves(work): have[unit(work)][leaf] += 1
    reachable = defaultdict(set)
    for units in holds.values():
        for work, held in units.items(): reachable[work] |= set(held)
    total = Counter(composer(work) for work in reachable)
    complete, done = Counter(), set()
    def update(works):
        for work in works:
            if work in reachable and work not in done and sum(have[work][leaf] > 0 for leaf in reachable[work]) >= .9 * len(reachable[work]):
                done.add(work); complete[composer(work)] += 1
    update(list(have))
    ranked = sorted((by for by in total if popularity.get(by)), key=lambda by: -popularity[by])
    def report(label):
        share = lambda some: f'{sum(complete[by] for by in some)}/{sum(total[by] for by in some)}'
        log(f'{label}: works held of the top 10 composers {share(ranked[:10])}, top 50 {share(ranked[:50])}, all {share(total)}')
    report('now')
    if args.status:
        for by in ranked[:50]: print(f'  {name[by]}: {complete[by]}/{total[by]}')
        return

    # ---- greedy pick -----------------------------------------------------------------------------
    recorded = Counter(work for works in performed.values() for work in {unit(work) for work in works})
    def gain(release):
        score = 0
        for work, held in holds[release].items():
            parts, worth = len(leaves(work)), 0
            for leaf, recording in held.items():
                n = have[work][leaf]
                if recording in taken or n >= len(REPEAT): continue
                worth += REPEAT[n]
                if n: worth += REPEAT[n] * min(4, math.log10(1 + recorded[work]))  # repeats go to much-recorded works
            score += 2 ** ((popularity.get(composer(work), 20) - 60) / 7) * worth / parts * (len(held) / parts if parts > 1 else 1)
        album = album_of[release]
        return score / (len(tracks[release]) + 6) * (1 + min(album[0][0] or 0, 60) / 30 if album else 1)

    # A release's gain only falls as others are picked, so a stale best goes back in the heap.
    heap = [(-gain(release), release) for release in holds if not why[release]]
    heapq.heapify(heap)
    plan = []
    while heap and len(plan) < args.limit:
        _, release = heapq.heappop(heap)
        now = gain(release)
        if now <= 0: continue
        if heap and -now > heap[0][0] + 1e-12:
            heapq.heappush(heap, (-now, release)); continue
        plan.append(release)
        for work, held in holds[release].items():
            for leaf, recording in held.items():
                if recording not in taken: have[work][leaf] += 1
        taken.update(tracks[release]); update(holds[release])
        if len(plan) % 500 == 0: report(f'after {len(plan)} albums')
    report(f'after {len(plan)} albums')
    Path(args.out).write_text(json.dumps(
        [{'releaseMbid': release, 'spotifyAlbumId': album_of[release] and album_of[release][1]} for release in plan]))
    log(f'wrote {len(plan)} releases to {args.out}; first:')
    for release in plan[:20]: print(f'  {title[release]}')


main()
