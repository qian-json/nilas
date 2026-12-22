// scripts/deploy/finalize.ts: the step after `vite build` that writes 404.html
// with the site folder in its link and makes the link-preview tags full https
// addresses under SITE_URL.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { checkDist, headTags } from '../../scripts/deploy/dist';
import { BASE_PATH_TOKEN, NOT_FOUND_TEMPLATE, isCi, renderNotFoundPage, rewritePreviewTags, runFinalize } from '../../scripts/deploy/finish';
import { parseSiteUrl, type SiteAddress } from '../../scripts/deploy/site-url';

const root = resolve(__dirname, '../..');
const siteFiles = join(root, 'public');
const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
/** The lines of the head from the title to the last preview tag. */
const tagsHtml = indexHtml.slice(indexHtml.indexOf('<title>'), indexHtml.indexOf('<style>'));
const SITE_URL = 'https://example.github.io/nilas/';
const nilas: SiteAddress = { url: SITE_URL, basePath: '/nilas/' };

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A built site shaped like Vite's output, with the head lines of index.html and the files they name, and no 404.html. */
function fixtureDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nilas-finalize-'));
  made.push(dir);
  for (const f of ['social.png', 'favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) copyFileSync(join(siteFiles, f), join(dir, f));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets/index.js'), 'export {};\n');
  writeFileSync(
    join(dir, 'index.html'),
    `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n${tagsHtml}    <script type="module" crossorigin src="./assets/index.js"></script>\n  </head>\n  <body></body>\n</html>\n`,
  );
  return dir;
}

const capture = () => {
  const lines: string[] = [];
  return { lines, out: { log: (l: string) => lines.push(`log ${l}`), error: (l: string) => lines.push(`error ${l}`) } };
};

const metaContent = (html: string, key: string) =>
  headTags(html)
    .filter((t) => t.tag === 'meta' && (t.attrs.property ?? t.attrs.name) === key)
    .map((t) => t.attrs.content);

const homeHref = (html: string) => /<a id="home" href="([^"]*)"/.exec(html)?.[1];

describe('parseSiteUrl', () => {
  test('reads the configure-pages base_url with or without the last slash', () => {
    expect(parseSiteUrl('https://example.github.io/nilas')).toEqual(nilas);
    expect(parseSiteUrl('https://example.github.io/nilas/')).toEqual(nilas);
    expect(parseSiteUrl('  https://example.github.io/nilas  ')).toEqual(nilas);
  });

  test('gives the base path / on a user site and on a custom domain', () => {
    expect(parseSiteUrl('https://example.github.io')).toEqual({ url: 'https://example.github.io/', basePath: '/' });
    expect(parseSiteUrl('https://nilas.example.org/')).toEqual({ url: 'https://nilas.example.org/', basePath: '/' });
  });

  test('returns null when it is not set', () => {
    expect(parseSiteUrl(undefined)).toBeNull();
    expect(parseSiteUrl('')).toBeNull();
    expect(parseSiteUrl('  ')).toBeNull();
  });

  test('refuses an address that is not a full https address of a folder', () => {
    expect(() => parseSiteUrl('example.github.io/nilas')).toThrow(/not a full address/);
    expect(() => parseSiteUrl('http://example.github.io/nilas')).toThrow(/https/);
    expect(() => parseSiteUrl('https://example.github.io/nilas?x=1')).toThrow(/query string/);
    expect(() => parseSiteUrl('https://example.github.io/nilas#top')).toThrow(/fragment/);
    expect(() => parseSiteUrl('https://me:pw@example.github.io/nilas')).toThrow(/password/);
    expect(() => parseSiteUrl('https://example.github.io/ni"las')).toThrow(/characters/);
    expect(() => parseSiteUrl('https://example.github.io/nilas//')).toThrow(/characters/);
  });
});

describe('renderNotFoundPage', () => {
  const template = readFileSync(NOT_FOUND_TEMPLATE, 'utf8');

  test('the template holds the token in its link home', () => {
    expect(homeHref(template)).toBe(BASE_PATH_TOKEN);
  });

  test('writes the base path into the link home and leaves no token', () => {
    const page = renderNotFoundPage(template, '/nilas/');
    expect(homeHref(page)).toBe('/nilas/');
    expect(page).not.toContain(BASE_PATH_TOKEN);
    expect(homeHref(renderNotFoundPage(template, '/'))).toBe('/');
  });

  test('refuses a base path that does not start and end with "/" or could break the HTML', () => {
    for (const bad of ['nilas/', '/nilas', './', '/a"b/', '/<x>/']) {
      expect(() => renderNotFoundPage(template, bad), bad).toThrow(/base path/);
    }
    expect(() => renderNotFoundPage('<a href="./">x</a>', '/nilas/')).toThrow(/no %BASE_PATH%/);
  });
});

describe('rewritePreviewTags', () => {
  const page = `<html><head>\n${tagsHtml}</head><body></body></html>`;

  test('makes og:image and twitter:image full https addresses under the site', () => {
    const { html } = rewritePreviewTags(page, nilas);
    expect(metaContent(html, 'og:image')).toEqual(['https://example.github.io/nilas/social.png']);
    expect(metaContent(html, 'twitter:image')).toEqual(['https://example.github.io/nilas/social.png']);
  });

  test('adds og:url once, before </head>, when the page has none', () => {
    const { html, changes } = rewritePreviewTags(page, nilas);
    expect(metaContent(html, 'og:url')).toEqual([SITE_URL]);
    expect(html.indexOf('og:url')).toBeLessThan(html.indexOf('</head>'));
    expect(changes).toContain(`og:url = ${SITE_URL} (added)`);
  });

  test('replaces an og:url that is there', () => {
    const { html } = rewritePreviewTags(page.replace('</head>', '<meta content="./" property="og:url"></head>'), nilas);
    expect(metaContent(html, 'og:url')).toEqual([SITE_URL]);
    expect(html.match(/og:url/g)).toHaveLength(1);
  });

  test('leaves every other tag as it was', () => {
    const { html } = rewritePreviewTags(page, nilas);
    const others = (h: string) => headTags(h).filter((t) => !/^(og:image|twitter:image|og:url)$/.test(t.attrs.property ?? t.attrs.name ?? ''));
    expect(others(html)).toEqual(others(page));
    expect(html.replace(/[ \t]*<meta [^>]*(og:image"|twitter:image"|og:url")[^>]*>[ \t]*\n?/g, '')).toBe(
      page.replace(/[ \t]*<meta [^>]*(og:image"|twitter:image"|og:url")[^>]*>[ \t]*\n?/g, ''),
    );
  });

  test('gives the same page when it runs a second time', () => {
    const once = rewritePreviewTags(page, nilas).html;
    const twice = rewritePreviewTags(once, nilas);
    expect(twice.html).toBe(once);
    expect(twice.changes).toEqual([]);
  });

  test('keeps a full address and resolves "../" and a query against the site folder', () => {
    const custom = page
      .replace('<meta property="og:image" content="./social.png" />', '<meta property="og:image" content="https://cdn.example.org/a.png" />')
      .replace('<meta name="twitter:image" content="./social.png" />', "<meta name=twitter:image content='img/s.png?v=2&x=1'>");
    const { html } = rewritePreviewTags(custom, nilas);
    expect(metaContent(html, 'og:image')).toEqual(['https://cdn.example.org/a.png']);
    expect(html).toContain('content="https://example.github.io/nilas/img/s.png?v=2&amp;x=1"');
  });

  test('refuses an image path from the server root, an empty one, and a page with no </head>', () => {
    expect(() => rewritePreviewTags(page.replace('content="./social.png"', 'content="/social.png"'), nilas)).toThrow(/starts with "\/"/);
    expect(() => rewritePreviewTags(page.replace('content="./social.png"', 'content=""'), nilas)).toThrow(/empty/);
    expect(() => rewritePreviewTags('<meta property="og:image" content="./a.png">', nilas)).toThrow(/<\/head>/);
  });
});

describe('isCi', () => {
  test('reads CI and GITHUB_ACTIONS', () => {
    expect(isCi({ CI: 'true' })).toBe(true);
    expect(isCi({ GITHUB_ACTIONS: 'true' })).toBe(true);
    expect(isCi({ CI: '1' })).toBe(true);
    expect(isCi({})).toBe(false);
    expect(isCi({ CI: 'false' })).toBe(false);
    expect(isCi({ CI: '0', GITHUB_ACTIONS: '' })).toBe(false);
  });
});

describe('runFinalize', () => {
  test('with SITE_URL=https://example.github.io/nilas/: full og:image and og:url, and 404.html links to /nilas/', () => {
    const dir = fixtureDist();
    const { lines, out } = capture();
    expect(runFinalize(['--', dir], { SITE_URL, CI: 'true' }, out)).toBe(0);
    const index = readFileSync(join(dir, 'index.html'), 'utf8');
    expect(metaContent(index, 'og:image')).toEqual(['https://example.github.io/nilas/social.png']);
    expect(metaContent(index, 'twitter:image')).toEqual(['https://example.github.io/nilas/social.png']);
    expect(metaContent(index, 'og:url')).toEqual(['https://example.github.io/nilas/']);
    const notFound = readFileSync(join(dir, '404.html'), 'utf8');
    expect(homeHref(notFound)).toBe('/nilas/');
    expect(lines[0]).toBe('log Wrote 404.html; its link points at /nilas/ and keeps the query string.');
    expect(lines[1]).toMatch(/^log index\.html for https:\/\/example\.github\.io\/nilas\/: og:image = https:/);
    // The finished folder passes the dist check with the published address.
    expect(checkDist(dir, undefined, nilas)).toEqual([]);
  });

  test('takes the configure-pages base_url as it comes, without the last slash', () => {
    const dir = fixtureDist();
    expect(runFinalize([dir], { SITE_URL: 'https://example.github.io/nilas', CI: 'true' }, capture().out)).toBe(0);
    expect(metaContent(readFileSync(join(dir, 'index.html'), 'utf8'), 'og:url')).toEqual([SITE_URL]);
    expect(homeHref(readFileSync(join(dir, '404.html'), 'utf8'))).toBe('/nilas/');
  });

  test('on a custom domain the 404 link points at /', () => {
    const dir = fixtureDist();
    expect(runFinalize([dir], { SITE_URL: 'https://nilas.example.org' }, capture().out)).toBe(0);
    expect(homeHref(readFileSync(join(dir, '404.html'), 'utf8'))).toBe('/');
    expect(metaContent(readFileSync(join(dir, 'index.html'), 'utf8'), 'og:image')).toEqual(['https://nilas.example.org/social.png']);
  });

  test('replaces a 404.html that the build copied from public/', () => {
    const dir = fixtureDist();
    writeFileSync(join(dir, '404.html'), '<a href="./">old</a>');
    const { lines, out } = capture();
    expect(runFinalize([dir], { SITE_URL }, out)).toBe(0);
    expect(homeHref(readFileSync(join(dir, '404.html'), 'utf8'))).toBe('/nilas/');
    expect(lines[0]).toMatch(/^log Replaced 404\.html/);
  });

  test('a second run changes nothing', () => {
    const dir = fixtureDist();
    runFinalize([dir], { SITE_URL }, capture().out);
    const before = [readFileSync(join(dir, 'index.html'), 'utf8'), readFileSync(join(dir, '404.html'), 'utf8')];
    const { lines, out } = capture();
    expect(runFinalize([dir], { SITE_URL }, out)).toBe(0);
    expect([readFileSync(join(dir, 'index.html'), 'utf8'), readFileSync(join(dir, '404.html'), 'utf8')]).toEqual(before);
    expect(lines[1]).toBe(`log index.html for ${SITE_URL}: no change.`);
  });

  test('fails on a CI runner when SITE_URL is missing, and writes nothing', () => {
    for (const env of [{ CI: 'true' }, { GITHUB_ACTIONS: 'true', SITE_URL: '' }]) {
      const dir = fixtureDist();
      const before = readFileSync(join(dir, 'index.html'), 'utf8');
      const { lines, out } = capture();
      expect(runFinalize([dir], env, out)).toBe(1);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^error SITE_URL is not set\. In the publish workflow it comes from the configure-pages step/);
      expect(existsSync(join(dir, '404.html'))).toBe(false);
      expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe(before);
    }
  });

  test('without SITE_URL on a laptop: 404.html links to / and the preview tags stay relative', () => {
    const dir = fixtureDist();
    const before = readFileSync(join(dir, 'index.html'), 'utf8');
    const { lines, out } = capture();
    expect(runFinalize([dir], {}, out)).toBe(0);
    expect(homeHref(readFileSync(join(dir, '404.html'), 'utf8'))).toBe('/');
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe(before);
    expect(lines[1]).toMatch(/^log SITE_URL is not set, so the preview tags stay relative/);
  });

  test('fails on a bad SITE_URL, a missing folder and an image path from the server root', () => {
    expect(runFinalize([fixtureDist()], { SITE_URL: 'http://example.github.io/nilas' }, capture().out)).toBe(1);
    expect(runFinalize([join(tmpdir(), 'nilas-finalize-missing')], { SITE_URL }, capture().out)).toBe(1);
    const dir = fixtureDist();
    const index = join(dir, 'index.html');
    writeFileSync(index, readFileSync(index, 'utf8').replace('<meta property="og:image" content="./social.png" />', '<meta property="og:image" content="/social.png" />'));
    const { lines, out } = capture();
    expect(runFinalize([dir], { SITE_URL }, out)).toBe(1);
    expect(lines.at(-1)).toMatch(/^error og:image "\/social\.png" starts with "\/"/);
  });

  test('returns 2 on an unknown option or a second folder', () => {
    expect(runFinalize(['--base', '/x/'], {}, capture().out)).toBe(2);
    expect(runFinalize(['a', 'b'], {}, capture().out)).toBe(2);
  });

  test('finishes dist under the working folder by default', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'nilas-finalize-cwd-'));
    made.push(cwd);
    const { lines, out } = capture();
    expect(runFinalize([], {}, out, cwd)).toBe(1);
    expect(lines[0]).toBe(`error The site folder ${join(cwd, 'dist')} has no index.html. Run the build first.`);
  });
});

describe('scripts/deploy/finalize.ts on the command line', () => {
  const cli = (dir: string, extra: Record<string, string>) => {
    const env: Record<string, string | undefined> = { ...process.env, ...extra };
    if (!('SITE_URL' in extra)) delete env.SITE_URL;
    return spawnSync('npx', ['vite-node', 'scripts/deploy/finalize.ts', '--', dir], { cwd: root, encoding: 'utf8', timeout: 60_000, env });
  };

  test('exits 1 as CI without SITE_URL, then 0 with it, and check-dist passes with the same SITE_URL', () => {
    const dir = fixtureDist();
    const missing = cli(dir, { CI: 'true' });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toMatch(/SITE_URL is not set/);
    const done = cli(dir, { CI: 'true', SITE_URL: 'https://example.github.io/nilas' });
    expect(done.status, done.stderr).toBe(0);
    expect(done.stdout).toMatch(/404\.html; its link points at \/nilas\//);
    const check = spawnSync('npx', ['vite-node', 'scripts/deploy/check-dist.ts', '--', dir], {
      cwd: root,
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, SITE_URL: 'https://example.github.io/nilas' },
    });
    expect(check.status, check.stderr).toBe(0);
    expect(check.stdout).toMatch(/Link previews and 404\.html point at https:\/\/example\.github\.io\/nilas\//);
  }, 180_000);
});

describe('where og:url goes', () => {
  test('on its own line, indented one step past </head>, when </head> starts a line', () => {
    const page = '<html>\n  <head>\n    <meta property="og:image" content="./a.png" />\n  </head>\n</html>\n';
    expect(rewritePreviewTags(page, nilas).html).toBe(
      '<html>\n  <head>\n    <meta property="og:image" content="https://example.github.io/nilas/a.png" />\n    <meta property="og:url" content="https://example.github.io/nilas/" />\n  </head>\n</html>\n',
    );
  });

  test('right before </head> when it shares a line', () => {
    expect(rewritePreviewTags('<head><title>x</title></head>', nilas).html).toBe(
      '<head><title>x</title><meta property="og:url" content="https://example.github.io/nilas/" /></head>',
    );
  });
});
