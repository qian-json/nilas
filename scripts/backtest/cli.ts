// Command-line and config-file handling for run.ts. No side effects here.
import { readFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { csvAdapter, type CsvColumns, type LakeDefaults, type PresetName } from './csv';
import type { RecordAdapter } from './types';

/** One CSV source as written in a config file. Only column names, no functions. */
export interface SourceConfig {
  path: string;
  name?: string;
  preset?: PresetName;
  /** One lake id for every row, for files without an id column. */
  lakeId?: string;
  columns?: Partial<Record<keyof CsvColumns, string>>;
  defaults?: Partial<LakeDefaults>;
  lakes?: Record<string, Partial<LakeDefaults>>;
}

export interface BacktestConfig {
  sources: SourceConfig[];
  /** Shared per-lake fill for every source. */
  lakes?: Record<string, Partial<LakeDefaults>>;
  out?: string;
}

export interface CliPlan {
  config: BacktestConfig;
  out: string | null;
  offline: boolean;
  cacheDir: string | null;
  today: string | null;
}

export const USAGE = `Usage:
  npx vite-node scripts/backtest/run.ts -- <config.json> [options]
  npx vite-node scripts/backtest/run.ts -- --csv <file> [--preset plain|eccc|liag]
      [--lake-id ID] [--name NAME] [--lat N --lon N] [--depth pond|small|large] [--area KM2] [options]

Options:
  --out <file>      write the Markdown report here (default: print it)
  --offline         use only cached weather; never touch the network
  --cache <dir>     weather cache folder (default: scripts/backtest/cache)
  --today <date>    treat this as today (YYYY-MM-DD)
`;

const PRESETS: readonly string[] = ['plain', 'eccc', 'liag'];
const DEPTHS: readonly string[] = ['pond', 'small', 'large'];

const OPTIONS = {
  csv: { type: 'string' as const, multiple: true as const },
  preset: { type: 'string' as const },
  'lake-id': { type: 'string' as const },
  name: { type: 'string' as const },
  lat: { type: 'string' as const },
  lon: { type: 'string' as const },
  depth: { type: 'string' as const },
  area: { type: 'string' as const },
  out: { type: 'string' as const },
  offline: { type: 'boolean' as const },
  cache: { type: 'string' as const },
  today: { type: 'string' as const },
  help: { type: 'boolean' as const, short: 'h' },
};

/** Lets "--lon -93" through: node's parser would read -93 as a flag. */
function joinNegatives(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') continue;
    if (['--lat', '--lon', '--area'].includes(a) && /^-\d/.test(argv[i + 1] ?? '')) {
      out.push(`${a}=${argv[++i]}`);
    } else out.push(a);
  }
  return out;
}

export async function planFromArgs(argv: string[], cwd = process.cwd()): Promise<CliPlan> {
  let parsed;
  try {
    parsed = parseArgs({ args: joinNegatives(argv), allowPositionals: true, options: OPTIONS });
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : String(e));
  }
  const { values, positionals } = parsed;
  if (values.help) throw new UsageError('');

  let config: BacktestConfig;
  if (positionals.length > 0) {
    if (values.csv) throw new UsageError('give a config file or --csv, not both');
    const file = resolve(cwd, positionals[0]);
    config = parseConfig(JSON.parse(await readFile(file, 'utf8')), dirname(file));
  } else if (values.csv?.length) {
    if (values.preset && !PRESETS.includes(values.preset)) throw new UsageError(`unknown preset "${values.preset}"`);
    if (values.depth && !DEPTHS.includes(values.depth)) throw new UsageError(`unknown depth class "${values.depth}"`);
    const defaults: Partial<LakeDefaults> = {};
    if (values.name) defaults.name = values.name;
    if (values.lat !== undefined) defaults.lat = toNum(values.lat, '--lat');
    if (values.lon !== undefined) defaults.lon = toNum(values.lon, '--lon');
    if (values.depth) defaults.depthClass = values.depth as LakeDefaults['depthClass'];
    if (values.area !== undefined) defaults.areaKm2 = toNum(values.area, '--area');
    const lakeId = values['lake-id'];
    config = {
      sources: values.csv.map((p) => ({
        path: resolve(cwd, p),
        preset: values.preset as PresetName | undefined,
        defaults,
        ...(lakeId ? { lakeId } : {}),
      })),
    };
  } else {
    throw new UsageError('nothing to run');
  }

  if (values.today !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(values.today)) throw new UsageError('--today must be YYYY-MM-DD');
  return {
    config,
    out: values.out ? resolve(cwd, values.out) : config.out ?? null,
    offline: values.offline ?? false,
    cacheDir: values.cache ? resolve(cwd, values.cache) : null,
    today: values.today ?? null,
  };
}

export class UsageError extends Error {}

function toNum(s: string, flag: string): number {
  const n = Number(s);
  if (!Number.isFinite(n)) throw new UsageError(`${flag} must be a number`);
  return n;
}

/** Checks a parsed JSON config and makes its paths absolute. */
export function parseConfig(raw: unknown, baseDir: string): BacktestConfig {
  const c = raw as Partial<BacktestConfig> | null;
  if (!c || !Array.isArray(c.sources) || c.sources.length === 0) throw new UsageError('config needs a non-empty "sources" list');
  const sources = c.sources.map((s, i) => {
    if (!s || typeof s.path !== 'string') throw new UsageError(`sources[${i}] needs a "path"`);
    if (s.preset !== undefined && !PRESETS.includes(s.preset)) throw new UsageError(`sources[${i}]: unknown preset "${s.preset}"`);
    return { ...s, path: resolve(baseDir, s.path) };
  });
  return { sources, lakes: c.lakes, out: typeof c.out === 'string' ? resolve(baseDir, c.out) : undefined };
}

export function adaptersFor(config: BacktestConfig): RecordAdapter[] {
  return config.sources.map((s) =>
    csvAdapter({
      path: s.path,
      name: s.name ?? (relative(process.cwd(), s.path) || s.path),
      preset: s.preset,
      columns: s.lakeId !== undefined ? { ...s.columns, lakeId: () => s.lakeId } : s.columns,
      defaults: s.defaults,
      lakes: { ...config.lakes, ...s.lakes },
    }),
  );
}
