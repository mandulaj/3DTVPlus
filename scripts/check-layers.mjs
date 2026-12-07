// Fetches one sample tile per catalogue layer and reports status + CORS.
// Run with: npm run check-layers
// Node >= 22.18 strips TypeScript types on import.
const { CATALOG, defaultParam } = await import('../src/layers/catalog.ts');

// z/x/y samples: Valais for alpine layers, in-country tiles for national services.
const SAMPLE = { default: [12, 2128, 1455], 'at-': [12, 2206, 1432], 'fr-': [12, 2121, 1463], 'de-': [12, 2180, 1400], 'it-bz': [12, 2176, 1444], 'no-': [10, 541, 285], 'us-': [10, 213, 389] };
const sampleFor = (id) => Object.entries(SAMPLE).find(([prefix]) => id.startsWith(prefix))?.[1] ?? SAMPLE.default;
const bboxFor = (id) =>
  id.startsWith('us-')
    ? '-11897270,4803914,-11818999,4882185'
    : id.startsWith('no-')
      ? '978394,8531595,1056665,8609866'
      : id.startsWith('at-tirol-')
        ? '1265000,5980000,1275000,5990000'
        : '782715,5792092,802283,5811660';

let failures = 0;
await Promise.all(
  CATALOG.map(async (def) => {
    try {
      let url = def.kind === 'style' ? def.styleUrl : def.resolveTiles ? await def.resolveTiles() : def.tiles;
      if (url.startsWith('topo://')) {
        console.log(`ok   ${def.id.padEnd(18)} client-protocol`);
        return;
      }
      let [z, x, y] = sampleFor(def.id);
      while (z > (def.maxzoom ?? 18)) { z--; x >>= 1; y >>= 1; }
      url = url.replace('blankless://', 'https://').replace('{bbox-epsg-3857}', bboxFor(def.id)).replace('{key}', 'none').replace('{param}', defaultParam(def) ?? '').replace('{z}', z).replace('{x}', x).replace('{y}', y);
      const response = await fetch(url, { headers: { Origin: 'http://localhost:5173' }, signal: AbortSignal.timeout(20000) });
      const cors = response.headers.get('access-control-allow-origin');
      // Key-protected layers are checked without a key: the endpoint must exist and refuse politely.
      const ok = def.needsKey ? [400, 401, 403, 404].includes(response.status) && cors !== null : response.ok && (def.needsProxy || cors === '*' || cors === 'http://localhost:5173');
      if (!ok) failures++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${def.id.padEnd(18)} ${response.status} cors=${cors ?? 'none'}${def.needsProxy ? ' (proxy layer)' : ''} ${(response.headers.get('content-type') ?? '').split(';')[0]}`);
    } catch (err) {
      failures++;
      console.log(`FAIL ${def.id.padEnd(18)} ${err.message}`);
    }
  }),
);
console.log(failures ? `\n${failures} layer(s) failed` : '\nall layers reachable');
process.exit(failures ? 1 : 0);
