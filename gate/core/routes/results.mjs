export function isResultsRoute(method, pathname) {
  return method === 'GET' && pathname === '/v1/results';
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

export function createResultsHandler({ results }) {
  return async function handleResults({ res, method, pathname, url }) {
    if (!isResultsRoute(method, pathname)) return false;
    const rawLimit = url.searchParams.get('limit');
    const rawBefore = url.searchParams.get('before');
    const limit = rawLimit === null ? 60 : Number(rawLimit);
    const before = rawBefore === null ? undefined : Number(rawBefore);
    if ((rawLimit !== null && !/^\d+$/.test(rawLimit)) || limit < 1 || limit > 200
      || (rawBefore !== null && (!/^\d+$/.test(rawBefore) || !Number.isSafeInteger(before)))) {
      send(res, 400, { error: { message: 'Choose a valid result limit and time.' } });
      return true;
    }
    try {
      const page = await results.list({ limit, before, routine: url.searchParams.get('routine') ?? undefined });
      send(res, 200, { ...page, results: page.results.map(({ tries: _tries, ...row }) => row) });
    } catch {
      send(res, 500, { error: { message: 'Could not read results on this PC.' } });
    }
    return true;
  };
}
