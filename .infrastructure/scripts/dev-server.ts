/**
 * Local preview: serves ../site and routes /api/* to the real Lambda handlers
 * with the in-memory store (no AWS account needed).
 *   npm run dev            -> http://localhost:8080
 */
import { createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import * as path from 'node:path';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { handler as catalog } from '../lambda/catalog';
import { handler as orders } from '../lambda/orders';
import type { Handler } from '../lambda/shared/http';

const PORT = Number(process.env.PORT ?? 8080);
const SITE_DIR = path.resolve(__dirname, '..', '..', 'site');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function route(method: string, pathname: string): { handler: Handler; params?: Record<string, string> } | undefined {
  if (method === 'GET' && pathname === '/api/products') return { handler: catalog };
  const product = /^\/api\/products\/([^/]+)$/.exec(pathname);
  if (method === 'GET' && product) return { handler: catalog, params: { id: decodeURIComponent(product[1]) } };
  if (method === 'POST' && pathname === '/api/orders') return { handler: orders };
  const m = /^\/api\/orders\/([^/]+)$/.exec(pathname);
  if (method === 'GET' && m) return { handler: orders, params: { id: decodeURIComponent(m[1]) } };
  return undefined;
}

async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return chunks.length ? Buffer.concat(chunks).toString('utf8') : undefined;
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  const method = req.method ?? 'GET';

  if (url.pathname.startsWith('/api/')) {
    const match = route(method, url.pathname);
    if (!match) {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"Not found"}');
      return;
    }
    const event = {
      rawPath: url.pathname,
      rawQueryString: url.search.slice(1),
      headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])),
      queryStringParameters: Object.fromEntries(url.searchParams),
      pathParameters: match.params,
      body: await readBody(req),
      isBase64Encoded: false,
      requestContext: { http: { method, path: url.pathname } },
    } as unknown as APIGatewayProxyEventV2;
    try {
      const result = await match.handler(event);
      res.writeHead(result.statusCode ?? 200, result.headers as Record<string, string>).end(result.body);
    } catch (err) {
      console.error(err);
      res.writeHead(500, { 'content-type': 'application/json' }).end('{"message":"Internal error"}');
    }
    console.log(method, url.pathname + url.search, res.statusCode);
    return;
  }

  let file = path.join(SITE_DIR, decodeURIComponent(url.pathname));
  if (!file.startsWith(SITE_DIR)) {
    res.writeHead(403).end();
    return;
  }
  try {
    if (statSync(file).isDirectory()) file = path.join(file, 'index.html');
    statSync(file);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(PORT, () => {
  console.log(`Legacy Nursery dev server: http://localhost:${PORT}`);
});
