export interface Viewer {
  user: { id: string; name: string } | null;
  isAdmin: boolean;
  spotify: { accessToken: string; expiresAt: number } | { error: string } | null;
}

/** Who is signed in, and their Spotify token, in one request. */
export async function readViewer(): Promise<Viewer> {
  const response = await fetch('/api/session', { cache: 'no-store' });
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  return response.json();
}
