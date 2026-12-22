// GitHub Pages serves 404.html for every address it does not have and keeps
// the address as typed. The page's script must point its one link at the site
// root: /<repo>/ on a github.io project site, / anywhere else.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, test } from 'vitest';

const page = readFileSync(resolve(__dirname, '../../scripts/deploy/site/404.html'), 'utf8');
const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

/** Runs the page's script as if the browser were at `address`; returns the link's href. */
function homeLinkAt(address: string): string | null {
  const url = new URL(address);
  let href: string | null = null;
  const link = { setAttribute: (name: string, value: string) => (name === 'href' ? (href = value) : undefined) };
  runInNewContext(scripts[0], {
    location: { hostname: url.hostname, pathname: url.pathname },
    document: { getElementById: (id: string) => (id === 'home' ? link : null) },
  });
  return href;
}

describe('the 404 page', () => {
  test('has one inline script and no files to load', () => {
    expect(scripts).toHaveLength(1);
    expect(page).not.toMatch(/<(?:script|link|img)\b[^>]*\s(?:src|href)\s*=\s*["'](?!#)[^"']*\.(?:js|css|png|svg)/i);
  });

  test('points the link at the project folder on a github.io project site', () => {
    expect(homeLinkAt('https://someone.github.io/nilas/no/such/page')).toBe('/nilas/');
    expect(homeLinkAt('https://someone.github.io/nilas/missing.html')).toBe('/nilas/');
    expect(homeLinkAt('https://someone.github.io/nilas/')).toBe('/nilas/');
  });

  test('points the link at / on a custom domain', () => {
    expect(homeLinkAt('https://nilas.example.org/no/such/page')).toBe('/');
    expect(homeLinkAt('https://nilas.example.org/')).toBe('/');
  });

  test('points the link at / on the bare github.io address', () => {
    expect(homeLinkAt('https://someone.github.io/')).toBe('/');
  });
});
