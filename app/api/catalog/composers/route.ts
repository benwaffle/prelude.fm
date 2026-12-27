import { getMusicBrainzCatalogComposers } from '@/app/actions/catalog-mb';
import { catalogueResponse } from '@/lib/catalogue-response';

export const dynamic = 'force-dynamic';

export async function GET() {
  return catalogueResponse(await getMusicBrainzCatalogComposers());
}
