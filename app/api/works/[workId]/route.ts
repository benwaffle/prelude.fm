import type { NextRequest } from 'next/server';
import { catalogueResponse } from '@/lib/catalogue-response';
import { getMusicBrainzWorkDetail } from '@/lib/musicbrainz-work-page';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ workId: string }> },
) {
  const { workId } = await params;
  return catalogueResponse(
    await getMusicBrainzWorkDetail(workId, request.nextUrl.searchParams.get('rec')),
  );
}
