// Serves dist/ under a subfolder, as GitHub Pages does, so a link starting with "/" fails here too.
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const BASE = '/free-play/';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Serve `dir` at http://localhost:<port>/free-play/. Port 0 picks a free one, for tests.
 * Resolves once listening, to `{ url, port, close }`. `url` ends in "/"; `close()` is async.
 */
export async function serve({ dir = DIST, port = 4173 } = {}) {
  const server = createServer((request, response) => {
    respond(path.resolve(dir), request, response).catch((error) => {
      console.error(error);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const actualPort = server.address().port;
  return {
    url: `http://localhost:${actualPort}${BASE}`,
    port: actualPort,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

async function respond(dir, request, response) {
  const send = (status, type, body, headers = {}) => {
    response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
    response.end(request.method === 'HEAD' ? undefined : body);
  };
  const text = (status, message, headers) => send(status, TYPES['.txt'], message, headers);

  if (request.method !== 'GET' && request.method !== 'HEAD') return text(405, 'Method not allowed');

  const [rawPath, query] = request.url.split(/\?(.*)/s);
  const redirect = (to) => text(301, '', { Location: query === undefined ? to : `${to}?${query}` });
  if (rawPath === BASE.slice(0, -1)) return redirect(BASE);
  if (!rawPath.startsWith(BASE)) return text(404, `Not found. The site is at ${BASE}, not at the top level.`);

  let relative;
  try {
    relative = decodeURIComponent(rawPath.slice(BASE.length));
  } catch {
    return text(400, 'Bad address');
  }
  const target = path.join(dir, relative);
  const inside = target === dir || target.startsWith(dir + path.sep);
  if (inside && !relative.includes('\0')) {
    const kind = await kindOf(target);
    if (kind === 'directory' && !rawPath.endsWith('/')) return redirect(`${rawPath}/`);
    // Like GitHub Pages, /play also finds play.html.
    const file =
      kind === 'directory' ? path.join(target, 'index.html')
      : kind === 'file' ? target
      : `${target}.html`;
    if (!(kind !== 'directory' && rawPath.endsWith('/')) && (await kindOf(file)) === 'file') {
      return send(200, TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', await readFile(file));
    }
  }
  text(404, 'Not found');
}

async function kindOf(target) {
  try {
    const info = await stat(target);
    return info.isDirectory() ? 'directory' : info.isFile() ? 'file' : null;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 4173);
  if ((await kindOf(DIST)) !== 'directory') {
    console.error('Nothing to serve: dist/ does not exist. Run "npm run build" first.');
    process.exitCode = 1;
  } else {
    try {
      const { url } = await serve({ port });
      console.log(`Serving dist/ at ${url} (Ctrl+C to stop)`);
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      console.error(`Port ${port} is already in use. Stop the other server, or run "PORT=4174 npm run serve".`);
      process.exitCode = 1;
    }
  }
}
