// Checks for notes/ship.md, the push-day note: the wording rules
// (notes/wording.md) and the list of outside hosts the app contacts.
//
// notes/ is not in the repo, so tests/deploy/ship-notes.test.ts runs the
// check on the real note only where the note exists, and runs these
// functions on fixtures everywhere.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Words that tell a person the ice will hold them. Checked everywhere, code included. */
export const HOLD_WORDS = /safe|\bsolid\b|good to go|\btrust|guarantee/i;

/** A copy of the adverb, -ly and hype lists in tests/ui/words.test.ts. */
const BANNED_ADVERBS = new Set([
  'just', 'simply', 'really', 'truly', 'very', 'quite', 'basically', 'actually', 'literally',
  'easily', 'quickly', 'completely', 'fully', 'highly', 'extremely', 'incredibly', 'seamlessly',
  'effortlessly', 'perfectly', 'totally', 'absolutely', 'definitely', 'certainly', 'surely',
  'clearly', 'obviously', 'essentially', 'significantly', 'accurately', 'precisely', 'reliably',
  'super', 'pretty', 'somewhat', 'rather', 'instantly', 'finally', 'suddenly', 'probably',
]);
const OK_LY = new Set([
  'only', 'early', 'daily', 'hourly', 'nightly', 'weekly', 'monthly', 'yearly', 'july', 'italy',
  'family', 'apply', 'reply', 'rely', 'supply', 'ally', 'fly', 'assembly', 'anomaly',
]);
const HYPE = [
  'magic', 'magical', 'stunning', 'powerful', 'seamless', 'cutting-edge', 'revolutionary', 'revolutionize',
  'game-changing', 'game changer', 'groundbreaking', 'innovative', 'amazing', 'awesome', 'incredible',
  'unleash', 'supercharge', 'effortless', 'blazing', 'world-class', 'state-of-the-art', 'next-generation',
  'delve', 'elevate', 'unlock', 'empower', 'leverage', 'journey', 'mystery', 'maybe', 'beautiful',
  'ultimate', 'best-in-class', 'robust',
];

/** Prose of a Markdown note: no fenced code, no inline code, no link targets, no bare addresses. */
export function notesProse(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/https?:\/\/\S+/g, ' ');
}

/** The README's way of reading prose (tests/ui/words.test.ts readmeProse): inline code stays. */
export function readmeProse(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/https?:\/\/\S+/g, ' ');
}

/** Every wording problem in prose, as short labels. */
export function wordingProblems(prose: string): string[] {
  const out: string[] = [];
  if (HOLD_WORDS.test(prose)) out.push(`says the ice will hold "${prose.match(HOLD_WORDS)?.[0]}"`);
  if (/[—–]/.test(prose)) out.push('em or en dash');
  // A hyphen with a space on each side, inside a line, stands in for a dash.
  for (const line of prose.split('\n')) if (/\S\s+-\s+\S/.test(line.replace(/^\s*-\s/, ''))) out.push(`hyphen used as a dash: "${line.trim()}"`);
  if (/[→←⇒]|->/.test(prose)) out.push('arrow');
  if (/…|\.\.\./.test(prose)) out.push('ellipsis');
  if (/~/.test(prose)) out.push('tilde');
  const lower = prose.toLowerCase();
  for (const w of lower.match(/[a-z]+(?:-[a-z]+)*/g) ?? []) {
    for (const part of w.split('-')) {
      if (BANNED_ADVERBS.has(part)) out.push(`adverb "${part}"`);
      else if (/^[a-z]{2,}ly$/.test(part) && !OK_LY.has(part)) out.push(`-ly word "${part}"`);
    }
  }
  for (const h of HYPE) if (new RegExp(`(?<![\\w-])${h}(?![\\w-])`).test(lower)) out.push(`hype "${h}"`);
  for (const caps of prose.match(/\b[A-Z]{4,}\b/g) ?? []) out.push(`all capitals "${caps}"`);
  return out;
}

/** The fenced block under the "Privacy text for the README" heading, without its fences. */
export function readmeBlock(md: string): string | null {
  const at = md.search(/^## Privacy text for the readme/m);
  if (at < 0) return null;
  const m = /```[a-z]*\n([\s\S]*?)```/.exec(md.slice(at));
  return m ? m[1] : null;
}

/** The level-2 section of `md` whose heading starts with `heading`, or "". */
export function section(md: string, heading: string): string {
  for (const part of md.split(/^## /m).slice(1)) if (part.startsWith(heading)) return part;
  return '';
}

/** Source without comments. "https://" keeps its "//" because a colon comes before it. */
export function withoutComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

/** XML namespace names look like addresses but are never requested. */
const NOT_REQUESTED = new Set(['www.w3.org']);

/**
 * Outside hosts named in string literals of one source file (comments left out).
 * An address right after href= is a link a person clicks; any other is a request.
 */
export function hostsInSource(src: string): SourceHosts {
  const called = new Set<string>();
  const linked = new Set<string>();
  for (const m of withoutComments(src).matchAll(/(href=)?['"`]https?:\/\/([a-z0-9.-]+)/gi)) {
    const host = m[2].toLowerCase();
    if (NOT_REQUESTED.has(host)) continue;
    (m[1] ? linked : called).add(host);
  }
  return { called: [...called].sort(), linked: [...linked].sort() };
}

/** Files under src/ whose addresses are credit links a person clicks, not requests the app makes. */
export const LINK_FILES = new Set(['src/app/ui/words.ts', 'src/brand.ts']);

export interface SourceHosts {
  /** Hosts the app sends requests to. */
  called: string[];
  /** Hosts that appear only as links a person can click. */
  linked: string[];
}

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsFiles(p));
    else if (/\.(ts|js)$/.test(name)) out.push(p);
  }
  return out;
}

/** The outside hosts in a repo's src/ folder (and index.html), split into called and linked. */
export function sourceHosts(root: string): SourceHosts {
  const called = new Set<string>();
  const linked = new Set<string>();
  for (const file of tsFiles(join(root, 'src'))) {
    const rel = relative(root, file).split('\\').join('/');
    const found = hostsInSource(readFileSync(file, 'utf8'));
    for (const h of found.linked) linked.add(h);
    for (const h of found.called) (LINK_FILES.has(rel) ? linked : called).add(h);
  }
  for (const h of called) linked.delete(h);
  return { called: [...called].sort(), linked: [...linked].sort() };
}

export interface NotesInput {
  md: string;
  hosts: SourceHosts;
  /** The branches .github/workflows/pages.yml publishes on push. */
  publishBranches: string[];
}

/** Every problem with notes/ship.md, as sentences. An empty list means the note passes. */
export function shipNotesProblems({ md, hosts, publishBranches }: NotesInput): string[] {
  const out: string[] = [];
  if (HOLD_WORDS.test(md)) out.push(`The note says the ice will hold: "${md.match(HOLD_WORDS)?.[0]}".`);
  // Technical names the note cannot spell another way are written in `code`.
  for (const p of wordingProblems(notesProse(md))) out.push(`Wording: ${p}.`);

  const decision = section(md, "Jason's call");
  if (!decision) out.push('The branch decision has no section headed "Jason\'s call".');
  else {
    if (!/Option A/.test(decision) || !/Option B/.test(decision)) out.push('The branch decision does not list two options.');
    if (!/rough-v0/.test(decision)) out.push('The branch decision does not name the tag rough-v0.');
    for (const b of publishBranches) {
      if (!decision.includes(`branches: [${b}]`)) out.push(`The branch decision does not quote the workflow line "branches: [${b}]".`);
    }
  }

  const steps = section(md, 'Push-day steps');
  const source = steps.search(/Source to \*\*GitHub Actions\*\*/);
  const push = steps.search(/git push/);
  if (source < 0) out.push('The steps do not set Settings > Pages > Source to GitHub Actions.');
  if (push < 0) out.push('The steps do not show the git push command.');
  if (source >= 0 && push >= 0 && source > push) out.push('The steps set the Pages source after the push.');
  if (!/workflow_dispatch|Run workflow/.test(md)) out.push('The note does not say how to start the workflow by hand.');
  if (!section(md, 'How to roll back')) out.push('The note has no rollback section.');
  if (!/MIME/.test(md)) out.push('The note does not explain the MIME type error.');

  const privacy = section(md, 'Privacy: every outside host');
  const readme = readmeBlock(md);
  if (!privacy) out.push('The note has no section "Privacy: every outside host".');
  if (readme === null) out.push('The note has no README privacy text in a fenced block.');
  else for (const p of wordingProblems(readmeProse(readme))) out.push(`README text wording: ${p}.`);
  for (const h of hosts.called) {
    if (!privacy.includes(`\`${h}\``)) out.push(`The host list does not name ${h}, which the app calls.`);
    if (readme !== null && !readme.includes(h)) out.push(`The README text does not name ${h}, which the app calls.`);
  }
  for (const h of hosts.linked) if (!privacy.includes(`\`${h}\``)) out.push(`The host list does not name the link host ${h}.`);
  if (!/github\.io/.test(privacy) || (readme !== null && !/github\.io/.test(readme))) {
    out.push('The privacy text does not name GitHub Pages, which serves the page and sees share links.');
  }
  if (readme !== null && /only (to )?(three|3) services/i.test(readme)) out.push('The README text claims the location goes to three services only.');
  return out;
}
