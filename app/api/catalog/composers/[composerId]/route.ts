import { after } from 'next/server';
import { getMusicBrainzCatalogWorks } from '@/app/actions/catalog-mb';
import { catalogueResponse } from '@/lib/catalogue-response';
import { readStoredCatalogue } from '@/lib/musicbrainz-composer-catalogue';

export const dynamic = 'force-dynamic';

const FRESH_MS = 10 * 60 * 1000;

// Building Bach's catalogue takes seconds, so the last one built is shown and, once it is old, a
// new one is built after the answer has gone out.
export async function GET(_: Request, { params }: { params: Promise<{ composerId: string }> }) {
  const { composerId } = await params;
  const stored = await readStoredCatalogue(composerId);
  if (!stored) return catalogueResponse(await getMusicBrainzCatalogWorks(composerId));
  if (Date.now() - stored.countedAt.getTime() > FRESH_MS) {
    after(() => getMusicBrainzCatalogWorks(composerId));
  }
  return catalogueResponse({ composer: stored.composer, lines: stored.lines });
}
