import {
  getMusicBrainzCatalogRecordings,
  getMusicBrainzCatalogWorkHeader,
} from '@/app/actions/catalog-mb';
import { catalogueResponse } from '@/lib/catalogue-response';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, { params }: { params: Promise<{ workId: string }> }) {
  const { workId } = await params;
  const [header, recordings] = await Promise.all([
    getMusicBrainzCatalogWorkHeader(workId),
    getMusicBrainzCatalogRecordings(workId),
  ]);
  return catalogueResponse({ header, recordings });
}
