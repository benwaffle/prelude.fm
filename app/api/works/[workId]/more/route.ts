import { catalogueResponse } from '@/lib/catalogue-response';
import { getMoreByComposer } from '@/lib/musicbrainz-work-page';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, { params }: { params: Promise<{ workId: string }> }) {
  return catalogueResponse(await getMoreByComposer((await params).workId));
}
