import { catalogueResponse } from '@/lib/catalogue-response';
import { readArrangementRecordings } from '@/lib/musicbrainz-arrangements';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, { params }: { params: Promise<{ workId: string }> }) {
  return catalogueResponse(await readArrangementRecordings((await params).workId));
}
