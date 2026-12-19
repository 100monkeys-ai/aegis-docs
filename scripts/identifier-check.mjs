// No published file names a real identifier of ours: a tenant id, an email
// address of ours or of a person, a host's address or internal hostname, a
// team's name, or a person's name. Every example uses invented values: the
// placeholder tenant ids below, example.com addresses and hosts, and the
// documentation address ranges (192.0.2.0/24, 198.51.100.0/24,
// 203.0.113.0/24).
//
// Reads every file of the tree except lockfiles and this script, and prints
// every line matching an identifier pattern as file:line. Exits 1 on any
// hit, and on finding no file at all (a check that read nothing cannot fail).
//
// The tree is listed from the directory itself, never from git: a copy
// materialized from Carbon has no .git, and no step depends on one. Every
// .gitignore in the tree is honoured, each for the directory it sits in,
// so what is read is what the repository holds; .git itself is never read.
// A symlink is read as the file it names, as git lists it.
//
// Usage: node scripts/identifier-check.mjs   (npm run identifier:check)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const self = path.relative(root, fileURLToPath(import.meta.url));

// Invented tenant ids the docs may show. Any other t-<uuid> is refused.
const PLACEHOLDER_TENANTS = new Set(['t-3f2a9c1e-7b4d-4e8a-9c5f-1d2e3f4a5b6c']);

// Public addresses a page may name: they are someone else's, published.
const PUBLIC_ADDRESSES = [
  /^1\.1\.1\.1$/, // Cloudflare's resolver
  /^8\.8\.(8\.8|4\.4)$/, // Google's resolver
  /^35\.235\.240\.0$/, // Google's IAP TCP forwarding range
  /^169\.254\./, // link-local, cloud metadata
  /^(192\.0\.2|198\.51\.100|203\.0\.113)\./, // documentation ranges
  /^(0|127|224|255)\./,
  /^100\.64\.0\.0$/,
];
// Private ranges are free to use, except the ones our hosts use.
const OUR_PRIVATE = [/^10\.121\./, /^10\.110\./];

const PATTERNS = [
  ['tenant id', /\bt-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, (m) => !PLACEHOLDER_TENANTS.has(m.toLowerCase())],
  ['our email address', /@100monkeys\.ai\b/gi],
  ['a personal email address', /[a-z0-9._%+-]+@(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|proton|protonmail|pm)\.[a-z.]{2,}/gi],
  ['an internal hostname', /\b(aegis-node-[0-9a-z]+|nuclear-vm-[0-9a-z]+|nuclear-data)\b/gi],
  ['a team of ours', /\b(team|workspace use)\s+["'`]?100monkeys\b|\bInfra(structure)? team\b/gi],
  ['a person of ours', /\bjeshua\b/gi],
  [
    'a host address',
    /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.]*\d)/g,
    (m) => {
      const octets = m.split('.').map(Number);
      if (octets.some((n) => n > 255)) return false;
      if (OUR_PRIVATE.some((r) => r.test(m))) return true;
      const [a, b] = octets;
      const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
      return !isPrivate && !PUBLIC_ADDRESSES.some((r) => r.test(m));
    },
  ],
];

const skipped = (file) =>
  file === self || /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/.test(file) ||
  /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|pdf)$/i.test(file);

// One .gitignore line as a rule: a regular expression over a path relative
// to the file's directory, whether it re-includes (!), and whether it
// names only directories (a trailing /). A pattern with a slash before its
// end is anchored to that directory; one without matches at any depth.
const ignoreRule = (line) => {
  let pattern = line.replace(/(?<!\\)\s+$/, '');
  if (pattern === '' || pattern.startsWith('#')) return null;
  const negate = pattern.startsWith('!');
  if (negate) pattern = pattern.slice(1);
  if (pattern.startsWith('\\')) pattern = pattern.slice(1);
  const dirOnly = pattern.endsWith('/');
  if (dirOnly) pattern = pattern.slice(0, -1);
  const anchored = pattern.includes('/');
  if (pattern.startsWith('/')) pattern = pattern.slice(1);
  let body = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      const slashAfter = pattern[i + 2] === '/';
      body += slashAfter ? '(?:.*/)?' : '.*';
      i += slashAfter ? 2 : 1;
    } else if (c === '[' && pattern.indexOf(']', i + 2) > i) {
      const end = pattern.indexOf(']', i + 2);
      const set = pattern.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\');
      body += `[${set}]`;
      i = end;
    } else if (c === '*') body += '[^/]*';
    else if (c === '?') body += '[^/]';
    else if (c === '\\' && i + 1 < pattern.length) body += pattern[++i].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    else body += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  return { regex: new RegExp(`^${anchored ? '' : '(?:.*/)?'}${body}$`), negate, dirOnly };
};

// Whether a path is ignored: the last rule matching it wins, the deepest
// .gitignore's rules last, each tested on the path relative to its own
// directory.
const ignored = (rules, rel, isDir) => {
  let out = false;
  for (const { base, rule } of rules) {
    if (rule.dirOnly && !isDir) continue;
    if (base !== '' && !rel.startsWith(`${base}/`)) continue;
    if (rule.regex.test(base === '' ? rel : rel.slice(base.length + 1))) out = !rule.negate;
  }
  return out;
};

const listTree = (dir, base, inherited, out) => {
  const own = path.join(dir, '.gitignore');
  const rules = existsSync(own)
    ? [
        ...inherited,
        ...readFileSync(own, 'utf8')
          .split(/\r?\n/)
          .map(ignoreRule)
          .filter(Boolean)
          .map((rule) => ({ base, rule })),
      ]
    : inherited;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = base === '' ? entry.name : `${base}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === '.git' || ignored(rules, rel, true)) continue;
      listTree(path.join(dir, entry.name), rel, rules, out);
    } else if ((entry.isFile() || entry.isSymbolicLink()) && !ignored(rules, rel, false)) {
      out.push(rel);
    }
  }
  return out;
};

const files = listTree(root, '', [], [])
  .filter((f) => !skipped(f))
  .sort();

const hits = [];
for (const file of files) {
  let text;
  try {
    text = readFileSync(path.join(root, file), 'utf8');
  } catch {
    continue;
  }
  text.split('\n').forEach((line, index) => {
    for (const [what, pattern, keep] of PATTERNS) {
      for (const match of line.matchAll(pattern)) {
        if (!keep || keep(match[0])) hits.push(`${file}:${index + 1}: ${what}: ${match[0]}`);
      }
    }
  });
}

if (files.length === 0) {
  console.error('identifier check: found no file here; nothing was checked');
  process.exit(1);
}
if (hits.length > 0) {
  console.error(`identifier check: ${hits.length} real identifier(s) in ${files.length} files; use invented values:`);
  for (const hit of hits) console.error(hit);
  process.exit(1);
}
console.log(`identifier check: ${files.length} files, no real identifier`);
