// A static file server that answers the way GitHub Pages answers for a project site.
//
// Pages serves a repository's site at https://<owner>.github.io/<repo>/. This server
// serves a built folder at http://127.0.0.1:<port><base>, so a page that works here
// under /nilas/ should also work under /<repo>/ on Pages. It copies these Pages rules:
//
// - The site root without its slash (/nilas) redirects with 301 to /nilas/.
// - A folder path without a slash redirects with 301 to the path with a slash.
// - A folder path with a slash serves that folder's index.html.
// - A path with no extension serves <path>.html when that file exists.
// - Any other missing path answers 404 with the site's own 404.html when it has one.
// - Paths outside the base answer a plain 404, as github.io does for another repo.
// - The query string and the hash play no part in which file is served.
// - Content-Type comes from the file extension, with the types Pages sends. A .ts file
//   is sent as video/mp2t, as Pages does, so a page that loads source code fails here
//   with the same module MIME type error it would show on Pages.
// - Every answer carries Cache-Control: max-age=600, as Pages sends.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

/** Content types by extension, as GitHub Pages sends them. */
export const PAGES_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
  // Not a script type: a browser refuses to run a module sent with it.
  '.ts': 'video/mp2t',
  '.tsx': 'application/octet-stream',
};

/** The Content-Type Pages sends for a file name. */
export function pagesType(file: string): string {
  return PAGES_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/** "/nilas", "nilas/", "/nilas/" all become "/nilas/"; "" and "/" become "/". */
export function normalizeBase(base: string): string {
  const parts = base.split('/').filter(Boolean);
  return parts.length === 0 ? '/' : `/${parts.join('/')}/`;
}

export type Answer =
  | { kind: 'file'; status: 200 | 404; file: string; type: string }
  | { kind: 'redirect'; status: 301; location: string }
  | { kind: 'missing'; status: 404 }
  | { kind: 'refused'; status: 400 | 405 };

function isFile(p: string): boolean {
  return existsSync(p) && statSync(p).isFile();
}

function isDir(p: string): boolean {
  return existsSync(p) && statSync(p).isDirectory();
}

/**
 * What Pages would answer for a method and a request target (path plus optional query),
 * given the site folder and its base path. Pure apart from reading the folder.
 */
export function answerFor(dir: string, baseIn: string, method: string, target: string): Answer {
  if (method !== 'GET' && method !== 'HEAD') return { kind: 'refused', status: 405 };
  const base = normalizeBase(baseIn);
  const root = resolve(dir);
  const rawPath = target.split(/[?#]/)[0] || '/';
  const query = target.slice(rawPath.length).split('#')[0];

  let path: string;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    return { kind: 'refused', status: 400 };
  }
  if (path.includes('\0')) return { kind: 'refused', status: 400 };

  const notFound = (): Answer => {
    const page = join(root, '404.html');
    return isFile(page) ? { kind: 'file', status: 404, file: page, type: pagesType(page) } : { kind: 'missing', status: 404 };
  };

  // The base without its slash: Pages adds the slash.
  if (base !== '/' && path === base.slice(0, -1)) return { kind: 'redirect', status: 301, location: base + query };
  if (!path.startsWith(base)) return { kind: 'missing', status: 404 };

  const rel = path.slice(base.length);
  const full = resolve(root, rel);
  // A path that climbs out of the folder ("..") is a missing page, never a file outside.
  if (full !== root && !full.startsWith(root + sep)) return notFound();

  if (isDir(full)) {
    if (!path.endsWith('/')) return { kind: 'redirect', status: 301, location: rawPath + '/' + query };
    const index = join(full, 'index.html');
    return isFile(index) ? { kind: 'file', status: 200, file: index, type: pagesType(index) } : notFound();
  }
  if (isFile(full) && !path.endsWith('/')) return { kind: 'file', status: 200, file: full, type: pagesType(full) };
  if (extname(full) === '' && isFile(full + '.html')) {
    return { kind: 'file', status: 200, file: full + '.html', type: pagesType(full + '.html') };
  }
  return notFound();
}

export interface PagesServerOptions {
  dir: string;
  base: string;
  /** Called once per request with one line: status, method, target, content type. */
  log?: (line: string) => void;
}

const PLAIN_404 = '<!doctype html><title>404</title><p>There is no page at this address.</p>\n';

/** An http server for the folder. Call listen() on it. */
export function createPagesServer(opts: PagesServerOptions): Server {
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? 'GET';
    const target = req.url ?? '/';
    const a = answerFor(opts.dir, opts.base, method, target);
    res.setHeader('Cache-Control', 'max-age=600');
    let type = '';
    // The folder can change between answerFor's check and the read (a rebuild
    // empties dist), so a file that is gone by now answers a plain 404.
    let size = -1;
    if (a.kind === 'file') {
      try {
        size = statSync(a.file).size;
      } catch {
        size = -1;
      }
    }
    if (a.kind === 'file' && size >= 0) {
      type = a.type;
      res.writeHead(a.status, { 'Content-Type': a.type, 'Content-Length': size });
      if (method === 'HEAD') res.end();
      else {
        const stream = createReadStream(a.file);
        stream.on('error', () => res.destroy());
        stream.pipe(res);
      }
    } else if (a.kind === 'file') {
      type = 'text/html; charset=utf-8';
      res.writeHead(404, { 'Content-Type': type });
      res.end(method === 'HEAD' ? undefined : PLAIN_404);
    } else if (a.kind === 'redirect') {
      res.writeHead(a.status, { Location: a.location });
      res.end();
    } else {
      type = 'text/html; charset=utf-8';
      res.writeHead(a.status, { 'Content-Type': type, ...(a.status === 405 ? { Allow: 'GET, HEAD' } : {}) });
      res.end(method === 'HEAD' ? undefined : a.status === 404 ? PLAIN_404 : '');
    }
    const status = a.kind === 'file' && size < 0 ? 404 : a.status;
    opts.log?.(`${status} ${method} ${target}${a.kind === 'redirect' ? ` -> ${a.location}` : ''}${type ? ` [${type}]` : ''}`);
  });
}

/** The longest --max-minutes: one day. */
export const MAX_MINUTES = 1440;

export interface ServeArgs {
  dir: string;
  base: string;
  port: number;
  host: string;
  /** The server stops by itself after this many minutes, 0 for never. */
  maxMinutes: number;
}

/** Reads the command line. Throws a sentence that says what is wrong. */
export function parseServeArgs(args: readonly string[], cwd = process.cwd()): ServeArgs {
  const out: ServeArgs = { dir: resolve(cwd, 'dist'), base: '/nilas/', port: 5272, host: '127.0.0.1', maxMinutes: 30 };
  const rest = args.filter((a) => a !== '--');
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value.`);
    i++;
    if (flag === '--dir') out.dir = resolve(cwd, value);
    else if (flag === '--base') out.base = normalizeBase(value);
    else if (flag === '--host') out.host = value;
    else if (flag === '--port') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error(`--port needs a whole number from 0 to 65535, not "${value}".`);
      out.port = n;
    } else if (flag === '--max-minutes') {
      // setTimeout holds at most 2^31 - 1 ms (about 35,791 minutes); a longer
      // wait fires at once. A preview server needs a day at most.
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0 || n > MAX_MINUTES) {
        throw new Error(`--max-minutes needs a whole number from 0 to ${MAX_MINUTES}, not "${value}".`);
      }
      out.maxMinutes = n;
    } else throw new Error(`Unknown argument: ${flag}.`);
  }
  if (!isFile(join(out.dir, 'index.html'))) throw new Error(`${out.dir} has no index.html. Build the site first.`);
  return out;
}
