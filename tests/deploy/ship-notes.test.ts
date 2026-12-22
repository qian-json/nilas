import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  hostsInSource,
  notesProse,
  readmeBlock,
  shipNotesProblems,
  sourceHosts,
  wordingProblems,
  type SourceHosts,
} from '../../scripts/deploy/ship-notes';
import { parseYaml, type YamlValue } from '../../scripts/deploy/yaml';

const root = resolve(__dirname, '../..');
type Obj = { [key: string]: YamlValue };
const workflow = parseYaml(readFileSync(resolve(root, '.github/workflows/pages.yml'), 'utf8')) as Obj;
const publishBranches = (((workflow.on as Obj).push as Obj).branches as string[]).map(String);

// A note that passes, for the fixture tests. Each mutation below breaks one rule.
const HOSTS: SourceHosts = { called: ['api.example.org', 'tiles.example.org'], linked: ['credits.example.org'] };
const GOOD = [
  '# Publishing',
  '',
  "## Jason's call: which branch becomes main",
  '',
  'The workflow line is `branches: [main]`. Option A moves main and keeps the tag `rough-v0`. Option B keeps main.',
  '',
  '## Push-day steps',
  '',
  '1. Set Source to **GitHub Actions** before you push.',
  '2. Push:',
  '   ```sh',
  '   git push -u origin main',
  '   ```',
  '3. If a step fails, press Run workflow.',
  '',
  '## The `MIME` type error and its fix',
  '',
  'The browser got the wrong `MIME` type.',
  '',
  '## How to roll back',
  '',
  'Press "Re-run all jobs" on an older run.',
  '',
  '## Privacy: every outside host and what it receives',
  '',
  '| `<user>.github.io` | the page |',
  '| `api.example.org` | the point |',
  '| `tiles.example.org` | the map squares |',
  'Links: `credits.example.org`.',
  '',
  '## Privacy text for the readme (`README.md`)',
  '',
  '```md',
  '## Privacy',
  '',
  '- GitHub Pages (`<user>.github.io`) sends the page.',
  '- `api.example.org` gets the point. `tiles.example.org` sends the map.',
  '```',
  '',
].join('\n');

const problems = (md: string, hosts: SourceHosts = HOSTS) => shipNotesProblems({ md, hosts, publishBranches: ['main'] });

describe('ship notes checker, on fixtures', () => {
  test('a note with every part passes', () => {
    expect(problems(GOOD)).toEqual([]);
  });

  test('"safe" anywhere fails, inside code too', () => {
    expect(problems(GOOD.replace('the page |', 'the page; the ice is safe |')).join(' ')).toMatch(/ice will hold/);
    expect(problems(GOOD.replace('git push -u origin main', 'git push -u origin main # unsafe')).join(' ')).toMatch(/ice will hold/);
  });

  test('adverbs, dashes, arrows and all-caps words in prose fail; code spans are skipped', () => {
    expect(problems(GOOD.replace('Press "Re-run', 'Quickly press "Re-run')).join(' ')).toMatch(/adverb "quickly"/);
    expect(problems(GOOD.replace('Option B keeps main.', 'Option B — keeps main.')).join(' ')).toMatch(/dash/);
    expect(problems(GOOD.replace('Option B keeps main.', 'Option B - keeps main.')).join(' ')).toMatch(/hyphen used as a dash/);
    expect(problems(GOOD.replace('before you push.', 'before you push -> done.')).join(' ')).toMatch(/arrow/);
    expect(problems(GOOD.replace('The browser got', 'The HTTPS browser got')).join(' ')).toMatch(/all capitals "HTTPS"/);
    expect(wordingProblems(notesProse('The `HTTPS` request and `README.md` are code.'))).toEqual([]);
  });

  test('the README text is checked as the README is: inline code is prose there', () => {
    expect(problems(GOOD.replace('sends the page.', 'sends the page `CLICK`.')).join(' ')).toMatch(/README text wording: all capitals "CLICK"/);
    expect(problems(GOOD.replace('sends the map.', 'sends the map seamlessly.')).join(' ')).toMatch(/README text wording/);
  });

  test('a host the app calls must be in the host list and in the README text', () => {
    const more: SourceHosts = { ...HOSTS, called: [...HOSTS.called, 'mirror.example.net'] };
    const p = problems(GOOD, more);
    expect(p).toContain('The host list does not name mirror.example.net, which the app calls.');
    expect(p).toContain('The README text does not name mirror.example.net, which the app calls.');
    expect(problems(GOOD.replace('Links: `credits.example.org`.', ''))).toContain(
      'The host list does not name the link host credits.example.org.',
    );
  });

  test('GitHub Pages must be named, and "only three services" is refused', () => {
    expect(problems(GOOD.replace('| `<user>.github.io` | the page |', '')).join(' ')).toMatch(/GitHub Pages/);
    const three = GOOD.replace('sends the page.', 'sends the page. Your location goes only to three services.');
    expect(problems(three)).toContain('The README text claims the location goes to three services only.');
  });

  test('the branch decision must be Jason\'s, list two options, name rough-v0 and quote the workflow branch', () => {
    expect(problems(GOOD.replace("## Jason's call", '## My call')).join(' ')).toMatch(/Jason's call/);
    expect(problems(GOOD.replace('Option B keeps main.', '')).join(' ')).toMatch(/two options/);
    expect(problems(GOOD.replace('`rough-v0`', 'the old tag')).join(' ')).toMatch(/rough-v0/);
    expect(shipNotesProblems({ md: GOOD, hosts: HOSTS, publishBranches: ['release'] }).join(' ')).toMatch(/branches: \[release\]/);
  });

  test('the Pages source must be set before the push', () => {
    const late = GOOD.replace('1. Set Source to **GitHub Actions** before you push.\n', '').replace(
      '3. If a step fails',
      '3. Set Source to **GitHub Actions**.\n4. If a step fails',
    );
    expect(problems(late)).toContain('The steps set the Pages source after the push.');
  });

  test('missing sections are named', () => {
    const p = problems('# Empty\n');
    expect(p).toContain('The note has no rollback section.');
    expect(p).toContain('The note has no README privacy text in a fenced block.');
    expect(p).toContain('The steps do not set Settings > Pages > Source to GitHub Actions.');
  });

  test('readmeBlock reads the fenced block under its heading only', () => {
    expect(readmeBlock(GOOD)).toMatch(/^## Privacy\n/);
    expect(readmeBlock('## Other\n```md\nx\n```\n')).toBeNull();
  });
});

describe('outside hosts in the source', () => {
  test('hostsInSource reads string literals, skips comments and XML namespaces, and tells links from requests', () => {
    const src = [
      "// See https://comment.example.org/page",
      '/* https://block.example.org */',
      "const A = 'https://api.example.org/v1';",
      'const B = `https://tiles.example.org/${z}/${x}/${y}.png`; // https://trailing.example.org',
      "const NS = 'http://www.w3.org/2000/svg';",
      'el.innerHTML = \'<a href="https://credits.example.org/c">c</a>\';',
    ].join('\n');
    expect(hostsInSource(src)).toEqual({ called: ['api.example.org', 'tiles.example.org'], linked: ['credits.example.org'] });
  });

  test('this repo calls the lake, weather and map hosts', () => {
    const { called } = sourceHosts(root);
    for (const h of ['nominatim.openstreetmap.org', 'photon.komoot.io', 'api.open-meteo.com', 'archive-api.open-meteo.com', 'tile.openstreetmap.org']) {
      expect(called).toContain(h);
    }
  });
});

const notesPath = resolve(root, 'notes/ship.md');

// notes/ is not in the repo. On GitHub's runner this part is skipped; where the note exists,
// it must pass every rule against this checkout's src/ and pages.yml.
describe.skipIf(!existsSync(notesPath))('notes/ship.md', () => {
  test('passes the wording rules, names every outside host and marks the branch decision as Jason\'s', () => {
    const md = readFileSync(notesPath, 'utf8');
    expect(shipNotesProblems({ md, hosts: sourceHosts(root), publishBranches })).toEqual([]);
  });
});
