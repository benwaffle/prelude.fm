// A long run from a cloud container loses the odd database request (a dropped connection, a 502).
// Call before importing `@/lib/db`: the client keeps the `fetch` it finds. Statements a run sends
// are upserts and status changes, so one that reached the database before its answer was lost can
// be sent again.
const ATTEMPTS = 4;

export function retryDatabaseRequests(databaseUrl = process.env.TURSO_DATABASE_URL!) {
  const host = new URL(databaseUrl).host;
  const send = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).host !== host) return send(input, init);
    for (let attempt = 1; ; attempt++) {
      let problem: string;
      try {
        const response = await send(request.clone());
        if (response.status !== 502 || attempt === ATTEMPTS) return response;
        problem = 'HTTP 502';
      } catch (error) {
        if (attempt === ATTEMPTS) throw error;
        const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
        problem = String(cause);
      }
      console.error(`  database request failed (${problem}), trying again`);
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  };
}
