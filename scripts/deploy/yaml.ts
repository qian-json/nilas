// A small reader for the block-style YAML used in .github/workflows.
//
// It reads nested mappings, lists, plain and quoted scalars, flow lists such
// as [main], and comments. It does not read anchors, multi-line strings or
// flow mappings; it throws on anything it does not understand, so a test that
// uses it fails loudly instead of passing on a misread file.

export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue };

interface Line {
  indent: number;
  text: string;
  number: number;
}

function stripComment(raw: string): string {
  let quote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i);
    }
  }
  return raw;
}

function scalar(text: string, line: number): YamlValue {
  const t = text.trim();
  if (t === '' || t === '~' || t === 'null') return null;
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  if (t.startsWith('[')) {
    if (!t.endsWith(']')) throw new Error(`line ${line}: unclosed flow list`);
    const inner = t.slice(1, -1).trim();
    return inner === '' ? [] : inner.split(',').map((part) => scalar(part, line));
  }
  if (t.startsWith('{') || t.startsWith('&') || t.startsWith('*') || t === '|' || t === '>') {
    throw new Error(`line ${line}: unsupported YAML "${t}"`);
  }
  return t;
}

/** Splits "key: value" at the first colon outside quotes and ${{ }} expressions. */
function splitKey(text: string): [string, string] | null {
  const m = /^("[^"]*"|'[^']*'|[^:'"\s][^:]*?):(?:\s+(.*))?$/.exec(text);
  if (!m) return null;
  return [String(scalar(m[1], 0)), m[2] ?? ''];
}

function parseBlock(lines: Line[], start: number, indent: number): [YamlValue, number] {
  const first = lines[start];
  if (first.text.startsWith('- ') || first.text === '-') {
    const list: YamlValue[] = [];
    let i = start;
    while (i < lines.length && lines[i].indent === indent && (lines[i].text.startsWith('- ') || lines[i].text === '-')) {
      const rest = lines[i].text.slice(1).trimStart();
      const itemIndent = indent + (lines[i].text.length - rest.length);
      if (rest === '') {
        const [value, next] = parseBlock(lines, i + 1, lines[i + 1].indent);
        list.push(value);
        i = next;
      } else if (splitKey(rest)) {
        // "- key: value" opens a mapping whose other keys sit at itemIndent.
        const inner: Line[] = [{ indent: itemIndent, text: rest, number: lines[i].number }];
        let j = i + 1;
        while (j < lines.length && lines[j].indent >= itemIndent) inner.push(lines[j++]);
        list.push(parseBlock(inner, 0, itemIndent)[0]);
        i = j;
      } else {
        list.push(scalar(rest, lines[i].number));
        i++;
      }
    }
    return [list, i];
  }
  const map: { [key: string]: YamlValue } = {};
  let i = start;
  while (i < lines.length && lines[i].indent === indent) {
    const kv = splitKey(lines[i].text);
    if (!kv) throw new Error(`line ${lines[i].number}: expected "key: value", got "${lines[i].text}"`);
    const [key, rest] = kv;
    if (key in map) throw new Error(`line ${lines[i].number}: duplicate key "${key}"`);
    if (rest.trim() === '' && i + 1 < lines.length && lines[i + 1].indent > indent) {
      const [value, next] = parseBlock(lines, i + 1, lines[i + 1].indent);
      map[key] = value;
      i = next;
    } else if (rest.trim() === '' && i + 1 < lines.length && lines[i + 1].indent === indent && lines[i + 1].text.startsWith('- ')) {
      // A list may sit at the same indent as its key.
      const [value, next] = parseBlock(lines, i + 1, indent);
      map[key] = value;
      i = next;
    } else {
      map[key] = scalar(rest, lines[i].number);
      i++;
    }
  }
  if (i < lines.length && lines[i].indent > indent) {
    throw new Error(`line ${lines[i].number}: unexpected indent`);
  }
  return [map, i];
}

/** Parses a block-style YAML document. Throws on syntax it does not support. */
export function parseYaml(source: string): YamlValue {
  const lines: Line[] = [];
  source.split(/\r?\n/).forEach((raw, index) => {
    if (raw.includes('\t')) throw new Error(`line ${index + 1}: tab character`);
    const text = stripComment(raw).trimEnd();
    if (text.trim() === '') return;
    lines.push({ indent: text.length - text.trimStart().length, text: text.trimStart(), number: index + 1 });
  });
  if (lines.length === 0) return null;
  const [value, end] = parseBlock(lines, 0, lines[0].indent);
  if (end !== lines.length) throw new Error(`line ${lines[end].number}: could not read past here`);
  return value;
}
