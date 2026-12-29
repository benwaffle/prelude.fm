# prelude.fm

A streaming front end for classical music. It plays through Spotify, and uses MusicBrainz to group
tracks into works, movements and recordings, by composer and catalogue number.

Next.js on Vercel, with Turso (libSQL) as the database.

## Running it

Needs Node 22 and pnpm.

```bash
pnpm install
pnpm dev   # http://127.0.0.1:3000 (Spotify refuses localhost as a redirect)
pnpm test  # builds its own SQLite database, no credentials needed
```

The app and most scripts need the [environment variables](docs/operations.md#environment).

[AGENTS.md](AGENTS.md) says how work is done here and indexes the [docs](docs/README.md).
