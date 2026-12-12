import { scan } from './scan.js';
import { isAddress } from './solana.js';
import { ScanError } from './sources.js';

const ACTION_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
  'access-control-allow-headers': 'Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids',
  'access-control-expose-headers': 'X-Action-Version, X-Blockchain-Ids',
  'x-action-version': '2.4',
  'x-blockchain-ids': 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
};
const MANIFEST = { rules: [
  { pathPattern: '/label/*', apiPath: '/api/actions/nutrition/*' },
  { pathPattern: '/api/actions/**', apiPath: '/api/actions/**' },
] };
const json = (body, status = 200, action = false) => Response.json(body, {
  status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(action ? ACTION_HEADERS : {}) },
});

async function actionResponse(request, url, mint, options) {
  if (!isAddress(mint)) throw new ScanError(400, 'Supply a valid Solana token mint.');
  if (request.method === 'POST') {
    let payload;
    try { payload = await request.json(); }
    catch { throw new ScanError(400, 'Expected a JSON action request.'); }
    if (!isAddress(payload?.account)) throw new ScanError(400, 'A valid Solana account is required by the Action request.');
    const target = new URL('/label/' + mint, url.origin);
    if (options.snapshotOnly) target.searchParams.set('mode', 'snapshot');
    return json({ type: 'external-link', externalLink: target.href }, 200, true);
  }
  if (request.method !== 'GET') throw new ScanError(405, 'Use GET, POST, or OPTIONS.');
  const result = await scan(mint, { ...options, mintOnly: true });
  const [line] = result.lines;
  const exit = line.exits[1].cash;
  const payout = exit === null ? 'USDC proceeds unknown' : 'about $' + exit.toFixed(2) + ' in USDC';
  const text = ['A $1,000 sale: ' + payout + '.', ...line.warning, result.source + ' · ' + result.asOf + '.', 'Powered by CoinGecko.'].join(' ');
  const href = new URL('/api/actions/nutrition', url.origin);
  href.searchParams.set('mint', mint);
  if (options.snapshotOnly) href.searchParams.set('mode', 'snapshot');
  return json({
    type: 'action', title: line.symbol + ' · Token Nutrition Label', icon: new URL('/brand-icon.png', url.origin).href,
    description: 'Liquidity grade ' + line.grade + '. ' + text,
    label: 'View token label', links: { actions: [{ type: 'external-link', label: 'View token label', href: href.href }] },
  }, 200, true);
}

export async function handle(request, env, snapshot, transport = fetch) {
  const url = new URL(request.url);
  const path = url.pathname;
  const action = path.startsWith('/api/actions/') || path === '/actions.json';
  if (action && request.method === 'OPTIONS') return new Response(null, { status: 204, headers: ACTION_HEADERS });
  try {
    if (path === '/actions.json' && request.method === 'GET') return json(MANIFEST, 200, true);
    const mode = url.searchParams.get('mode');
    if ((action || path === '/api/scan') && mode && !['live', 'snapshot'].includes(mode)) throw new ScanError(400, 'Unknown scan mode.');
    const options = { snapshot, env, transport, snapshotOnly: mode === 'snapshot' };
    const actionPath = /^\/api\/actions\/nutrition(?:\/([^/]+))?\/?$/.exec(path);
    if (actionPath) return await actionResponse(request, url, actionPath[1] || url.searchParams.get('mint'), options);
    if (request.method !== 'GET' && request.method !== 'HEAD') throw new ScanError(405, 'Use GET to read this resource.');
    if (path === '/api/examples') return json({ examples: snapshot.examples });
    if (path === '/api/scan') return json(await scan(url.searchParams.get('address'), options));
    if (path.startsWith('/api/')) throw new ScanError(404, 'Endpoint not found.');
    if (path.startsWith('/label/')) {
      if (!isAddress(path.slice(7))) throw new ScanError(404, 'Unknown token label.');
      return env.ASSETS.fetch(new Request(new URL('/', url.origin), { method: request.method }));
    }
    return env.ASSETS.fetch(request);
  } catch (error) {
    if (error instanceof ScanError) return json({ message: error.message, error: error.message }, error.status, action);
    return json({ message: 'The scan could not be completed. Please try again.' }, 503, action);
  }
}
