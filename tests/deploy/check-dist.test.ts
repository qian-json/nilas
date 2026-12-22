import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { checkDist, headTags, listFiles, runCheckDist } from '../../scripts/deploy/dist';

const root = resolve(__dirname, '../..');

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Writes a site folder from a map of relative path to contents. */
function site(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'nilas-dist-'));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const goodIndex = [
  '<!doctype html><html><head>',
  '<meta property="og:image" content="https://someone.github.io/nilas/social.png">',
  '<meta name="twitter:image" content="./social.png">',
  '<link rel="stylesheet" href="./assets/index.css">',
  '<link rel="icon" type="image/svg+xml" href="./favicon.svg">',
  '<link rel="preconnect" href="https://api.open-meteo.com">',
  '<script type="module" src="./assets/index.js"></script>',
  '</head><body><a href="#main">Skip</a><a href="./?sample=1">Sample</a></body></html>',
].join('\n');

/** Shaped like Vite's output with base "./": chunk imports, the preload list and new URL(). */
const goodSite = {
  'index.html': goodIndex,
  '404.html': readFileSync(resolve(root, 'scripts/deploy/site/404.html'), 'utf8'),
  'favicon.svg': '<svg/>',
  'social.png': 'png',
  'assets/index.css': '@font-face { src: url(./font.woff2) format("woff2"); } .a { background: url("data:image/png;base64,AA=="); }',
  'assets/font.woff2': 'x',
  'assets/index.js': [
    'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./map.js","./map.css"])))=>i.map(i=>d[i]);',
    'import("./scene.js"); import(`./map.js`);',
    'const u = new URL("./font.woff2", import.meta.url); const p = "./?sample=1"; const r = "../";',
  ].join('\n'),
  'assets/map.js': 'import{a}from"./index.js";export{a};',
  'assets/map.css': '.m{}',
  'assets/scene.js': 'export {};',
};

const messages = (dir: string) => checkDist(dir).map((p) => `${p.file}: ${p.message}`);

describe('checkDist passes', () => {
  test('a site whose references are all relative and present', () => {
    expect(checkDist(site(goodSite))).toEqual([]);
  });

  test('query strings and fragments on a present file', () => {
    const dir = site({ ...goodSite, 'index.html': goodIndex.replace('./favicon.svg', './favicon.svg?v=2#x') });
    expect(checkDist(dir)).toEqual([]);
  });

  test('a relative link-preview image that is present', () => {
    const dir = site({ ...goodSite, 'index.html': goodIndex.replace('https://someone.github.io/nilas/social.png', './social.png') });
    expect(checkDist(dir)).toEqual([]);
  });

  test('the 404 page this repo ships, on its own terms', () => {
    const page = readFileSync(resolve(root, 'scripts/deploy/site/404.html'), 'utf8');
    expect(page).not.toMatch(/\s(?:src|href)\s*=\s*["']\//);
    expect(page).toMatch(/id="home"/);
  });
});

describe('checkDist fails', () => {
  test('when the folder does not exist', () => {
    const problems = checkDist(join(tmpdir(), 'nilas-dist-missing-folder'));
    expect(problems).toHaveLength(1);
    expect(problems[0].message).toMatch(/does not exist/);
  });

  test.each(['index.html', '404.html'])('when %s is missing', (name) => {
    const files: Record<string, string> = { ...goodSite };
    delete files[name];
    expect(checkDist(site(files))).toContainEqual({ file: name, message: 'This required file is missing.' });
  });

  test('when index.html names no favicon', () => {
    const dir = site({ ...goodSite, 'index.html': goodIndex.replace('<link rel="icon" type="image/svg+xml" href="./favicon.svg">', '') });
    expect(messages(dir)).toEqual(['index.html: The page names no favicon. Add <link rel="icon" href="./...">.']);
  });

  test('when the favicon file is missing', () => {
    const { 'favicon.svg': _icon, ...rest } = goodSite;
    expect(messages(site(rest))).toEqual(['index.html: "./favicon.svg" names a file that is not in the site folder.']);
  });

  test('when index.html names no link-preview image', () => {
    const dir = site({ ...goodSite, 'index.html': goodIndex.replace(/<meta property="og:image"[^>]*>/, '') });
    expect(messages(dir)).toEqual([
      'index.html: The page names no link-preview image. Add <meta property="og:image" content="..."> with a 1200x630 image.',
    ]);
  });

  test('when the link-preview image file is missing', () => {
    const { 'social.png': _image, ...rest } = goodSite;
    const problems = messages(site(rest));
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^index\.html: og:image "https:\/\/someone\.github\.io\/nilas\/social\.png" names a file that is not/);
    expect(problems[1]).toMatch(/^index\.html: twitter:image: "\.\/social\.png" names a file that is not/);
  });

  test('when the link-preview image uses http', () => {
    const dir = site({ ...goodSite, 'index.html': goodIndex.replace('https://someone', 'http://someone') });
    expect(messages(dir)).toEqual([
      'index.html: og:image "http://someone.github.io/nilas/social.png" must use https, or link previews leave the image out.',
    ]);
  });

  test("on '/assets/x.js', a path that starts at the server root", () => {
    const dir = site({ ...goodSite, 'index.html': goodIndex.replace('./assets/index.js', '/assets/x.js') });
    expect(messages(dir)).toEqual([
      'index.html: "/assets/x.js" starts with "/", so on GitHub Pages it points at the server root and not at the site folder.',
    ]);
  });

  test('on an unquoted root path in HTML', () => {
    const dir = site({ ...goodSite, 'index.html': goodIndex.replace('src="./assets/index.js"', 'src=/assets/index.js') });
    expect(messages(dir)[0]).toMatch(/"\/assets\/index\.js" starts with "\/"/);
  });

  test('on a root path inside CSS and inside JavaScript', () => {
    const dir = site({
      ...goodSite,
      'assets/index.css': '@font-face { src: url(/assets/font.woff2); }',
      'assets/scene.js': 'const a = "/assets/font.woff2";',
    });
    expect(checkDist(dir).map((p) => p.file).sort()).toEqual(['assets/index.css', 'assets/scene.js']);
  });

  test("on './src/main.ts', the cause of the MIME-type error", () => {
    const dir = site({ ...goodSite, 'index.html': goodIndex.replace('./assets/index.js', './src/main.ts') });
    expect(messages(dir)).toEqual(['index.html: "./src/main.ts" points at source code, so the build was not published.']);
  });

  test('on a .ts file imported from JavaScript', () => {
    const dir = site({ ...goodSite, 'assets/scene.js': 'import("./scene.ts");' });
    expect(messages(dir)).toEqual(['assets/scene.js: "./scene.ts" points at source code, so the build was not published.']);
  });

  test('when a TypeScript file is in the folder', () => {
    const problems = checkDist(site({ ...goodSite, 'src/main.ts': 'export {};' }));
    expect(problems).toEqual([{ file: 'src/main.ts', message: 'A TypeScript source file is in the site folder.' }]);
  });

  test('when a dynamically imported chunk is missing', () => {
    const { 'assets/scene.js': _scene, ...rest } = goodSite;
    expect(messages(site(rest))).toEqual(['assets/index.js: "./scene.js" names a file that is not in the site folder.']);
  });

  test("when a chunk in Vite's preload list is missing", () => {
    const { 'assets/map.css': _css, ...rest } = goodSite;
    expect(messages(site(rest))).toEqual(['assets/index.js: "./map.css" names a file that is not in the site folder.']);
  });

  test('when a statically imported chunk is missing', () => {
    const dir = site({ ...goodSite, 'assets/map.js': 'import{a}from"./gone.js";export{a};' });
    expect(messages(dir)).toEqual(['assets/map.js: "./gone.js" names a file that is not in the site folder.']);
  });

  test('when a file named by new URL() is missing', () => {
    const { 'assets/font.woff2': _font, ...rest } = goodSite;
    // The stylesheet and the script both name the font.
    expect(messages(site(rest))).toEqual([
      'assets/index.css: "./font.woff2" names a file that is not in the site folder.',
      'assets/index.js: "./font.woff2" names a file that is not in the site folder.',
    ]);
  });

  test('on a reference to a file that is not there', () => {
    const dir = site({ ...goodSite, 'assets/index.css': '@font-face { src: url(./gone.woff2); }' });
    expect(messages(dir)).toEqual(['assets/index.css: "./gone.woff2" names a file that is not in the site folder.']);
  });

  test('on a reference that leaves the site folder', () => {
    const dir = site({ ...goodSite, 'assets/index.css': '.a { background: url(../../outside.png); }' });
    expect(checkDist(dir)[0].message).toMatch(/outside the site folder/);
  });

  test('on the unbuilt source index.html', () => {
    const source = readFileSync(resolve(root, 'index.html'), 'utf8');
    const problems = messages(site({ ...goodSite, 'index.html': source }));
    expect(problems).toContain('index.html: "./src/main.ts" points at source code, so the build was not published.');
  });
});

describe('headTags', () => {
  test('reads link and meta attributes with any quoting', () => {
    const tags = headTags(`<meta property=og:image content='./a.png'><LINK REL="icon" href=./i.svg>`);
    expect(tags).toEqual([
      { tag: 'meta', attrs: { property: 'og:image', content: './a.png' } },
      { tag: 'link', attrs: { rel: 'icon', href: './i.svg' } },
    ]);
  });
});

describe('listFiles', () => {
  test('lists nested files with forward slashes, sorted', () => {
    expect(listFiles(site({ 'b.txt': '', 'a/c.js': '', 'a/b/d.css': '' }))).toEqual(['a/b/d.css', 'a/c.js', 'b.txt']);
  });
});

describe('runCheckDist', () => {
  const capture = () => {
    const lines: string[] = [];
    return { lines, out: { log: (l: string) => lines.push(`log ${l}`), error: (l: string) => lines.push(`error ${l}`) } };
  };

  test('returns 0 and says so for a ready folder', () => {
    const dir = site(goodSite);
    const { lines, out } = capture();
    expect(runCheckDist(['--', dir], out)).toBe(0);
    expect(lines).toEqual([`log The site folder ${dir} passed the check: 10 files, every reference is relative and present.`]);
  });

  test('returns 1 and lists each problem', () => {
    const { 'assets/scene.js': _scene, ...rest } = goodSite;
    const dir = site({ ...rest, 'index.html': goodIndex.replace('./assets/index.js', '/assets/x.js') });
    const { lines, out } = capture();
    expect(runCheckDist([dir], out)).toBe(1);
    expect(lines[0]).toBe(`error The site folder ${dir} is not ready to publish. 2 problem(s):`);
    expect(lines).toHaveLength(3);
  });

  test('checks dist under the working folder by default', () => {
    const cwd = site({});
    const { lines, out } = capture();
    expect(runCheckDist([], out, cwd)).toBe(1);
    expect(lines[1]).toMatch(/dist does not exist/);
  });

  test('returns 2 on an unknown option or a second folder', () => {
    expect(runCheckDist(['--fix'], capture().out)).toBe(2);
    expect(runCheckDist(['a', 'b'], capture().out)).toBe(2);
  });
});

describe('scripts/deploy/check-dist.ts on the command line', () => {
  const cli = (dir: string) =>
    spawnSync('npx', ['vite-node', 'scripts/deploy/check-dist.ts', '--', dir], { cwd: root, encoding: 'utf8', timeout: 60_000 });

  test('exits 0 on a ready folder and 1 on a broken one', () => {
    const good = cli(site(goodSite));
    expect(good.status, good.stderr).toBe(0);
    const bad = cli(site({ ...goodSite, 'index.html': goodIndex.replace('./assets/index.js', './src/main.ts') }));
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/points at source code/);
  }, 120_000);
});
