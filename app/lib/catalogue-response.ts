/** What the catalogue routes answer: the same for every reader, so the CDN keeps a copy. */
export function catalogueResponse(body: unknown): Response {
  return Response.json(body, {
    headers: {
      'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600',
    },
  });
}
