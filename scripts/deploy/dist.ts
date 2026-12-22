// Checks a built site folder before it goes to GitHub Pages.
//
// Pages serves the site under a sub-path (https://<user>.github.io/<repo>/),
// so every file the page loads must be addressed relative to the page. A path
// that starts with "/" points at the github.io root and fails with a 404. A
// reference to ./src/ or a .ts file means the raw source was published instead
// of the build, and the browser refuses it with a MIME-type error.
//
// Two files are the exception. 404.html is served at every missing address,
// at any depth, so its paths start at the server root and must stay inside
// the site folder. When SITE_URL is set (the publish workflow sets it), the
// link-preview tags in index.html must be full https addresses under it, and
// 404.html must link to the site folder; scripts/deploy/finalize.ts writes both.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative, resolve } from 'node:path';
import { parseSiteUrl, type SiteAddress } from './site-url';
import { FAULT_DIR } from './outage';

/**
 * Files the published site must contain, relative to the site folder.
 * index.html is the app. Pages serves 404.html for every path it does not have.
 */
export const REQUIRED_FILES = ['index.html', '404.html'];

/** One reason the folder is not ready to publish. */
export interface DistProblem {
  /** File the problem was found in, relative to the site folder. */
  file: string;
  message: string;
}

const ATTRIBUTE_REF = /\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const CSS_URL_REF = /url\(\s*["']?([^"')]+?)["']?\s*\)/gi;
/** A quoted string in built JavaScript that names a file under /assets/ from the server root. */
const JS_ROOT_ASSET = /["'`](\/assets\/[^"'`]+)["'`]/g;
/**
 * A quoted relative path in built JavaScript that names a file: chunk imports
 * (`import("./scene-x.js")`, `from "./index-x.js"`), Vite's preload list
 * (`["./map-x.js", "./map-x.css"]`) and `new URL("./font.woff2", import.meta.url)`.
 * Each is resolved against the JavaScript file, as the browser does.
 */
const JS_RELATIVE_FILE = /["'`](\.\.?\/[^"'`\s?#]+\.(?:m?js|css|tsx?|json|wasm|woff2?|ttf|otf|png|jpe?g|webp|avif|gif|svg|ico|txt|bin|glb|gltf))(?:[?#][^"'`\s]*)?["'`]/g;
const HEAD_TAG = /<(link|meta)\b([^>]*)>/gi;
const TAG_ATTRIBUTE = /([a-z][a-z0-9:_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

/** Every file under `dir`, as paths relative to it with forward slashes. */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const full = join(current, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(dir, full).split('\\').join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

/** True for references that leave the site: other hosts, data, anchors and the like. */
function isExternal(ref: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref);
}

/** Checks one reference found in `file`; returns a problem message or null. */
function checkRef(dir: string, file: string, ref: string): string | null {
  if (isExternal(ref)) return null;
  if (ref.startsWith('/')) {
    return `"${ref}" starts with "/", so on GitHub Pages it points at the server root and not at the site folder.`;
  }
  const path = ref.split(/[?#]/)[0];
  if (path === '' || path === '.' || path === './') return null;
  if (/(^|\/)src\//.test(path) || /\.tsx?$/.test(path)) {
    return `"${ref}" points at source code, so the build was not published.`;
  }
  const target = posix.normalize(posix.join(posix.dirname(file), path));
  if (target.startsWith('..')) return `"${ref}" points outside the site folder.`;
  if (!existsSync(join(dir, target))) return `"${ref}" names a file that is not in the site folder.`;
  return null;
}

/** The attributes of every <link> and <meta> tag in an HTML page, names in lower case. */
export function headTags(html: string): { tag: 'link' | 'meta'; attrs: Record<string, string> }[] {
  const out: { tag: 'link' | 'meta'; attrs: Record<string, string> }[] = [];
  for (const m of html.matchAll(HEAD_TAG)) {
    const attrs: Record<string, string> = {};
    for (const a of m[2].matchAll(TAG_ATTRIBUTE)) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? '';
    out.push({ tag: m[1].toLowerCase() as 'link' | 'meta', attrs });
  }
  return out;
}

/**
 * Checks the address of a link-preview image (og:image, twitter:image).
 * A relative address must name a file in the folder. A full address must use
 * https, and its path must end with a file in the folder, because the site
 * folder becomes the last part of the published address.
 */
function checkPreviewImage(dir: string, name: string, value: string): string | null {
  if (value === '') return `${name} is empty.`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    const message = checkRef(dir, 'index.html', value);
    return message ? `${name}: ${message}` : null;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return `${name} "${value}" is not a valid address.`;
  }
  if (url.protocol !== 'https:') return `${name} "${value}" must use https, or link previews leave the image out.`;
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  for (let i = 0; i < parts.length; i++) {
    if (existsSync(join(dir, ...parts.slice(i)))) return null;
  }
  return `${name} "${value}" names a file that is not in the site folder.`;
}

/**
 * Checks one path in 404.html. Pages serves that page at any depth, so a
 * relative path breaks one folder down; a path from the server root must stay
 * inside the site folder and name a file in it.
 */
function checkNotFoundRef(dir: string, ref: string, site: SiteAddress | null): string | null {
  if (isExternal(ref)) return null;
  if (!ref.startsWith('/')) {
    return `"${ref}" is relative. Pages serves 404.html at every missing address, so a relative path breaks one folder down. Run scripts/deploy/finalize.ts.`;
  }
  if (!site) return null;
  const path = ref.split(/[?#]/)[0];
  if (!path.startsWith(site.basePath)) return `"${ref}" points outside the site folder ${site.basePath}.`;
  const rest = path.slice(site.basePath.length);
  if (rest === '' || existsSync(join(dir, ...rest.split('/').filter(Boolean).map(decodeURIComponent)))) return null;
  return `"${ref}" names a file that is not in the site folder.`;
}

/** Checks that 404.html was finished for its address and links to the site folder. */
function checkNotFoundPage(dir: string, html: string, site: SiteAddress | null): DistProblem[] {
  const problems: DistProblem[] = [];
  if (html.includes('%BASE_PATH%')) {
    problems.push({ file: '404.html', message: 'The page still holds %BASE_PATH%. Run scripts/deploy/finalize.ts after the build.' });
  }
  for (const m of html.matchAll(ATTRIBUTE_REF)) {
    const ref = (m[1] ?? m[2] ?? m[3]).trim();
    if (ref === '%BASE_PATH%') continue;
    const message = checkNotFoundRef(dir, ref, site);
    if (message) problems.push({ file: '404.html', message });
  }
  if (site) {
    const links = [...html.matchAll(/<a\b[^>]*>/gi)].map((m) => headTags(m[0].replace(/^<a\b/i, '<link'))[0]?.attrs.href);
    if (!links.includes(site.basePath)) {
      problems.push({ file: '404.html', message: `The page has no link to the site folder ${site.basePath}.` });
    }
  }
  return problems;
}

/**
 * With SITE_URL set, a link-preview tag must be a full https address under it,
 * because link previews do not resolve relative addresses.
 */
function checkAbsolutePreview(name: string, value: string, site: SiteAddress): string | null {
  if (value.startsWith(site.url) && value.length > site.url.length) return null;
  return `${name} "${value}" must be a full https address under ${site.url}, or link previews leave the image out. Run scripts/deploy/finalize.ts with SITE_URL.`;
}

/** Checks that index.html names a favicon and a link-preview image. */
function checkIndexHead(dir: string, html: string, site: SiteAddress | null): DistProblem[] {
  const problems: DistProblem[] = [];
  const tags = headTags(html);
  const icons = tags.filter(
    (t) => t.tag === 'link' && (t.attrs.rel ?? '').toLowerCase().split(/\s+/).includes('icon') && t.attrs.href,
  );
  if (icons.length === 0) {
    problems.push({ file: 'index.html', message: 'The page names no favicon. Add <link rel="icon" href="./...">.' });
  }
  const meta = (key: string) =>
    tags.filter((t) => t.tag === 'meta' && ((t.attrs.property ?? t.attrs.name ?? '').toLowerCase() === key));
  const ogImages = meta('og:image');
  if (ogImages.length === 0) {
    problems.push({
      file: 'index.html',
      message: 'The page names no link-preview image. Add <meta property="og:image" content="..."> with a 1200x630 image.',
    });
  }
  for (const t of [...ogImages, ...meta('twitter:image')]) {
    const name = (t.attrs.property ?? t.attrs.name).toLowerCase();
    const value = (t.attrs.content ?? '').trim();
    const message = checkPreviewImage(dir, name, value) ?? (site ? checkAbsolutePreview(name, value, site) : null);
    if (message) problems.push({ file: 'index.html', message });
  }
  if (site) {
    const urls = meta('og:url').map((t) => (t.attrs.content ?? '').trim());
    if (urls.length !== 1 || urls[0] !== site.url) {
      problems.push({
        file: 'index.html',
        message: `og:url must be ${site.url} once; found ${urls.length === 0 ? 'none' : urls.map((u) => `"${u}"`).join(', ')}. Run scripts/deploy/finalize.ts with SITE_URL.`,
      });
    }
  }
  return problems;
}

/**
 * Returns every problem found in the built site folder `dir`; an empty list
 * means it is ready. `site` is the published address from SITE_URL, when known.
 */
export function checkDist(dir: string, required: readonly string[] = REQUIRED_FILES, site: SiteAddress | null = null): DistProblem[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    return [{ file: '.', message: `The site folder ${dir} does not exist. Run the build first.` }];
  }
  const problems: DistProblem[] = [];
  for (const file of required) {
    if (!existsSync(join(dir, file))) problems.push({ file, message: 'This required file is missing.' });
  }
  for (const file of listFiles(dir)) {
    if (file.startsWith(`${FAULT_DIR}/`)) {
      problems.push({ file, message: 'This file is from the local outage rehearsal (fault-inject.ts). Build again before you publish.' });
      continue;
    }
    const ext = posix.extname(file);
    if (ext === '.ts' || ext === '.tsx') {
      problems.push({ file, message: 'A TypeScript source file is in the site folder.' });
      continue;
    }
    if (ext !== '.html' && ext !== '.css' && ext !== '.js' && ext !== '.mjs') continue;
    const text = readFileSync(join(dir, file), 'utf8');
    if (file === '404.html') {
      problems.push(...checkNotFoundPage(dir, text, site));
      continue;
    }
    const refs: string[] = [];
    if (ext === '.html') for (const m of text.matchAll(ATTRIBUTE_REF)) refs.push(m[1] ?? m[2] ?? m[3]);
    if (ext === '.css' || ext === '.html') for (const m of text.matchAll(CSS_URL_REF)) refs.push(m[1]);
    if (ext === '.js' || ext === '.mjs') for (const m of text.matchAll(JS_RELATIVE_FILE)) refs.push(m[1]);
    for (const ref of refs) {
      const message = checkRef(dir, file, ref.trim());
      if (message) problems.push({ file, message });
    }
    if (ext === '.js' || ext === '.mjs') {
      for (const m of text.matchAll(JS_ROOT_ASSET)) {
        problems.push({ file, message: `"${m[1]}" starts with "/", so on GitHub Pages it points at the server root and not at the site folder.` });
      }
    }
    if (file === 'index.html') problems.push(...checkIndexHead(dir, text, site));
  }
  return problems;
}

/** What the command line writes to. */
export interface CheckOutput {
  log: (line: string) => void;
  error: (line: string) => void;
}

/**
 * Runs the check for the command line. `args` may hold one folder (default
 * "dist", resolved against `cwd`); a lone "--" is skipped. SITE_URL in `env`,
 * when set, turns on the checks for the published address. Returns the exit
 * code: 0 ready, 1 problems found, 2 bad arguments or a bad SITE_URL.
 */
export function runCheckDist(
  args: readonly string[],
  out: CheckOutput = console,
  cwd = process.cwd(),
  env: Record<string, string | undefined> = process.env,
): number {
  const rest = args.filter((a) => a !== '--');
  const unknown = rest.filter((a) => a.startsWith('-'));
  if (unknown.length > 0 || rest.length > 1) {
    out.error(`Usage: check-dist [folder]. Unexpected argument: ${[...unknown, ...rest.slice(1)].join(' ')}`);
    return 2;
  }
  let site: SiteAddress | null;
  try {
    site = parseSiteUrl(env.SITE_URL);
  } catch (e) {
    out.error((e as Error).message);
    return 2;
  }
  const dir = resolve(cwd, rest[0] ?? 'dist');
  const problems = checkDist(dir, REQUIRED_FILES, site);
  if (problems.length > 0) {
    out.error(`The site folder ${dir} is not ready to publish. ${problems.length} problem(s):`);
    for (const p of problems) out.error(`  ${p.file}: ${p.message}`);
    return 1;
  }
  const where = site ? ` Link previews and 404.html point at ${site.url}.` : '';
  out.log(`The site folder ${dir} passed the check: ${listFiles(dir).length} files, every reference is relative and present.${where}`);
  return 0;
}
