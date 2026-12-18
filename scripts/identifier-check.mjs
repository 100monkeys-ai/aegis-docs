// No published file names a real identifier of ours: a tenant id, an email
// address of ours or of a person, a host's address or internal hostname, a
// team's name, or a person's name. Every example uses invented values: the
// placeholder tenant ids below, example.com addresses and hosts, and the
// documentation address ranges (192.0.2.0/24, 198.51.100.0/24,
// 203.0.113.0/24).
//
// Reads every file git tracks except lockfiles and this script, and prints
// every line matching an identifier pattern as file:line. Exits 1 on any
// hit, and on finding no file at all (a check that read nothing cannot fail).
//
// Usage: node scripts/identifier-check.mjs   (npm run identifier:check)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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

const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && !skipped(f))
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
  console.error('identifier check: git tracks no file here; nothing was checked');
  process.exit(1);
}
if (hits.length > 0) {
  console.error(`identifier check: ${hits.length} real identifier(s) in ${files.length} files; use invented values:`);
  for (const hit of hits) console.error(hit);
  process.exit(1);
}
console.log(`identifier check: ${files.length} files, no real identifier`);
