import type { NextRequest } from 'next/server';
import { searchMusicBrainzWorks } from '@/app/actions/catalog-mb';
import { catalogueResponse } from '@/lib/catalogue-response';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  return catalogueResponse(
    await searchMusicBrainzWorks(request.nextUrl.searchParams.get('q') ?? ''),
  );
}
