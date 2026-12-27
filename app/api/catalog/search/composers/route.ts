import type { NextRequest } from 'next/server';
import { searchCatalogComposers } from '@/app/actions/catalog-mb';
import { catalogueResponse } from '@/lib/catalogue-response';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  return catalogueResponse(
    await searchCatalogComposers(request.nextUrl.searchParams.get('q') ?? ''),
  );
}
