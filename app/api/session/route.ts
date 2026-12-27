import { isAdminUser } from '@/lib/admin';
import { auth } from '@/lib/auth';
import type { Viewer } from '@/lib/viewer';

export const dynamic = 'force-dynamic';

const answer = (viewer: Viewer) =>
  Response.json(viewer, { headers: { 'Cache-Control': 'private, no-store' } });

export async function GET({ headers }: Request) {
  const session = await auth.api.getSession({ headers });
  if (!session) return answer({ user: null, isAdmin: false, spotify: null });
  const { id, name } = session.user;
  const [isAdmin, spotify] = await Promise.all([isAdminUser(id), spotifyToken(id, headers)]);
  return answer({ user: { id, name }, isAdmin, spotify });
}

/** Better Auth hands back the stored token until it has seconds left, so callers need its expiry. */
async function spotifyToken(userId: string, headers: Headers): Promise<Viewer['spotify']> {
  try {
    const token = await auth.api.getAccessToken({
      body: { providerId: 'spotify', userId },
      headers,
    });
    if (!token?.accessToken || !token.accessTokenExpiresAt) {
      return { error: 'No Spotify access token' };
    }
    return {
      accessToken: token.accessToken,
      expiresAt: new Date(token.accessTokenExpiresAt).getTime(),
    };
  } catch (error) {
    console.error('Failed to get a Spotify token:', error);
    return { error: error instanceof Error ? error.message : 'Unknown error' };
  }
}
