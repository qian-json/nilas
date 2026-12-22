// Finishes a built site folder for the address it is published at.
//
// Vite builds with base "./", so the folder works at any address. Two things
// cannot be relative:
// - Link previews (chat apps, X, Devpost) read og:image, twitter:image and
//   og:url from the static HTML and need full https addresses.
// - GitHub Pages serves 404.html at every address it does not have, at any
//   depth, so its link home must be a path from the server root.
// The publish workflow takes the address from actions/configure-pages
// (steps.pages.outputs.base_url) and passes it in as SITE_URL.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { headTags } from './dist';
import { SAFE_BASE_PATH, parseSiteUrl, type SiteAddress } from './site-url';

/** The text in the 404 template that is replaced with the base path. */
export const BASE_PATH_TOKEN = '%BASE_PATH%';

/** The 404 page this repo ships. */
export const NOT_FOUND_TEMPLATE = fileURLToPath(new URL('./site/404.html', import.meta.url));

/** Meta tags whose content is the link-preview image. */
const IMAGE_KEYS = new Set(['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src']);

/** The 404 page with the base path written into its link home. */
export function renderNotFoundPage(template: string, basePath: string): string {
  if (!SAFE_BASE_PATH.test(basePath)) throw new Error(`The base path "${basePath}" must start and end with "/".`);
  if (!template.includes(BASE_PATH_TOKEN)) throw new Error(`The 404 template has no ${BASE_PATH_TOKEN} to replace.`);
  return template.split(BASE_PATH_TOKEN).join(basePath);
}

const escapeAttribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const CONTENT_ATTRIBUTE = /(\scontent\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s"'>]+)/i;
const META_TAG = /<meta\b[^>]*>/gi;

/**
 * Makes og:image, twitter:image and og:url full addresses under `site`.
 * Adds og:url before </head> when the page has none. Running it twice gives
 * the same page. Throws on an image path that starts with "/", because that
 * points outside the site folder on a project site.
 */
export function rewritePreviewTags(html: string, site: SiteAddress): { html: string; changes: string[] } {
  const changes: string[] = [];
  let sawUrl = false;
  const out = html.replace(META_TAG, (tag) => {
    const attrs = headTags(tag)[0]?.attrs ?? {};
    const key = (attrs.property ?? attrs.name ?? '').toLowerCase();
    let value: string;
    if (key === 'og:url') {
      sawUrl = true;
      value = site.url;
    } else if (IMAGE_KEYS.has(key)) {
      const current = (attrs.content ?? '').trim();
      if (current === '') throw new Error(`${key} is empty.`);
      if (current.startsWith('/')) {
        throw new Error(`${key} "${current}" starts with "/", so it points outside the site folder. Use "./".`);
      }
      value = new URL(current, site.url).href;
    } else {
      return tag;
    }
    if (!CONTENT_ATTRIBUTE.test(tag)) throw new Error(`The ${key} tag has no content attribute.`);
    if (attrs.content !== value) changes.push(`${key} = ${value}`);
    return tag.replace(CONTENT_ATTRIBUTE, (_m, lead: string) => `${lead}"${escapeAttribute(value)}"`);
  });
  if (sawUrl) return { html: out, changes };
  const close = out.search(/<\/head>/i);
  if (close < 0) throw new Error('index.html has no </head>, so og:url cannot be added.');
  changes.push(`og:url = ${site.url} (added)`);
  const tag = `<meta property="og:url" content="${escapeAttribute(site.url)}" />`;
  // On its own line, with the indent of </head>, when </head> starts a line.
  const indent = /(^|\n)([ \t]*)$/.exec(out.slice(0, close));
  if (indent) {
    const lineStart = close - indent[2].length;
    return { html: `${out.slice(0, lineStart)}${indent[2]}  ${tag}\n${out.slice(lineStart)}`, changes };
  }
  return { html: out.slice(0, close) + tag + out.slice(close), changes };
}

/** True when the environment is a CI runner (GitHub Actions sets both). */
export function isCi(env: Record<string, string | undefined>): boolean {
  const on = (v: string | undefined) => v !== undefined && v !== '' && v !== '0' && v.toLowerCase() !== 'false';
  return on(env.CI) || on(env.GITHUB_ACTIONS);
}

/** What the command line writes to. */
export interface FinalizeOutput {
  log: (line: string) => void;
  error: (line: string) => void;
}

/**
 * Runs the finish step for the command line. `args` may hold one folder
 * (default "dist", resolved against `cwd`); a lone "--" is skipped. Reads
 * SITE_URL from `env`. Returns the exit code: 0 done, 1 failed, 2 bad arguments.
 *
 * Without SITE_URL on a CI runner it fails, because the published page would
 * carry relative preview addresses and a 404 link to the wrong folder. Without
 * SITE_URL elsewhere it writes 404.html with base path "/" and leaves the
 * preview tags relative.
 */
export function runFinalize(
  args: readonly string[],
  env: Record<string, string | undefined>,
  out: FinalizeOutput = console,
  cwd = process.cwd(),
  template = NOT_FOUND_TEMPLATE,
): number {
  const rest = args.filter((a) => a !== '--');
  const unknown = rest.filter((a) => a.startsWith('-'));
  if (unknown.length > 0 || rest.length > 1) {
    out.error(`Usage: finalize [folder]. Unexpected argument: ${[...unknown, ...rest.slice(1)].join(' ')}`);
    return 2;
  }
  const dir = resolve(cwd, rest[0] ?? 'dist');
  const index = join(dir, 'index.html');
  if (!existsSync(dir) || !statSync(dir).isDirectory() || !existsSync(index)) {
    out.error(`The site folder ${dir} has no index.html. Run the build first.`);
    return 1;
  }
  let site: SiteAddress | null;
  try {
    site = parseSiteUrl(env.SITE_URL);
  } catch (e) {
    out.error((e as Error).message);
    return 1;
  }
  if (!site && isCi(env)) {
    out.error(
      'SITE_URL is not set. In the publish workflow it comes from the configure-pages step ' +
        '(steps.pages.outputs.base_url). Without it, link previews get no image and the 404 page links to the wrong folder.',
    );
    return 1;
  }
  try {
    const basePath = site?.basePath ?? '/';
    const replaced = existsSync(join(dir, '404.html'));
    writeFileSync(join(dir, '404.html'), renderNotFoundPage(readFileSync(template, 'utf8'), basePath));
    out.log(`${replaced ? 'Replaced' : 'Wrote'} 404.html; its link points at ${basePath} and keeps the query string.`);
    if (!site) {
      out.log('SITE_URL is not set, so the preview tags stay relative. Set SITE_URL=https://<user>.github.io/<repo>/ to check a publish.');
      return 0;
    }
    const { html, changes } = rewritePreviewTags(readFileSync(index, 'utf8'), site);
    writeFileSync(index, html);
    out.log(`index.html for ${site.url}: ${changes.length === 0 ? 'no change' : changes.join('; ')}.`);
    return 0;
  } catch (e) {
    out.error((e as Error).message);
    return 1;
  }
}
