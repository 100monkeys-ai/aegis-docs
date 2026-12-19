// The workflow manifest reference's Action table names every action the
// orchestrator knows, in the orchestrator's order, and says which touch the
// world as the orchestrator does; the unknown-action refusal it quotes lists
// them in the same order. The orchestrator's list is read from its source,
// `orchestrator/core/src/domain/workflow.rs` (`ActionName::ALL`, `as_str`
// and `touches_the_world`), on aegis-orchestrator's main branch, or from
// the file AEGIS_WORKFLOW_RS names.
//
// Prints each difference and exits 1 on any, and when either list cannot be
// read (a check that read nothing cannot fail).
//
// Usage: node scripts/action-table-check.mjs   (npm run action-table:check)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = 'content/docs/reference/workflow-manifest.mdx';
const SOURCE_URL =
  'https://raw.githubusercontent.com/100monkeys-ai/aegis-orchestrator/main/orchestrator/core/src/domain/workflow.rs';

/** The body of the first `{ ... }` block after `start` in `text`, searched from `from`. */
function block(text, start, from = 0) {
  const at = text.indexOf(start, from);
  if (at < 0) throw new Error(`the orchestrator's source has no ${start}`);
  const open = text.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    if (text[i] === '}') depth -= 1;
    if (depth === 0) return text.slice(open + 1, i);
  }
  throw new Error(`${start} is not closed`);
}

/** The orchestrator's actions: each literal in order, and whether it touches the world. */
export function coreActions(source) {
  const impl = source.indexOf('impl ActionName {');
  if (impl < 0) throw new Error("the orchestrator's source has no impl ActionName");
  const literals = new Map(
    [...block(source, 'pub fn as_str(&self)', impl).matchAll(/ActionName::(\w+)\s*=>\s*"([a-z_]+)"/g)].map((m) => [
      m[1],
      m[2],
    ]),
  );
  const allAt = source.indexOf('pub const ALL:', impl);
  if (allAt < 0) throw new Error("the orchestrator's source has no ActionName::ALL");
  const all = source.slice(source.indexOf('[', source.indexOf('=', allAt)), source.indexOf('];', allAt));
  const order = [...all.matchAll(/ActionName::(\w+)/g)].map((m) => m[1]);
  const touching = new Set(
    [...block(source, 'pub fn touches_the_world(&self)', impl).matchAll(/ActionName::(\w+)/g)].map((m) => m[1]),
  );
  return order.map((variant) => {
    const name = literals.get(variant);
    if (!name) throw new Error(`ActionName::${variant} has no literal in as_str`);
    return { name, touches: touching.has(variant) };
  });
}

/** The page's actions: its Action table's rows, and the refusal's list. */
export function pageActions(page) {
  const section = page.slice(page.indexOf('### `kind: Action`'));
  const lines = section.split(/\r?\n/);
  const header = lines.findIndex((l) => l.startsWith('| `action` | `args` |'));
  if (header < 0) throw new Error(`${PAGE} has no Action table`);
  const rows = [];
  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith('|')) break;
    const cells = line.split(' | ');
    const name = /^\| `([a-z_]+)`$/.exec(cells[0])?.[1];
    if (!name) throw new Error(`a row of the Action table names no action: ${line}`);
    rows.push({ name, touches: cells[3].startsWith('Yes') });
  }
  const refusal = /the actions are ([a-z_, ]+)"/.exec(section)?.[1];
  if (!refusal) throw new Error(`${PAGE} quotes no unknown-action refusal`);
  return { rows, refusal: refusal.split(', ') };
}

/** Every difference between the orchestrator's list and the page's. */
export function differences(core, page) {
  const found = [];
  const names = core.map((a) => a.name);
  const rowNames = page.rows.map((r) => r.name);
  for (const name of names) if (!rowNames.includes(name)) found.push(`the table has no row for ${name}`);
  for (const name of rowNames) if (!names.includes(name)) found.push(`the table has ${name}, which is not an action`);
  if (found.length === 0 && rowNames.join() !== names.join()) {
    found.push(`the table's order is ${rowNames.join(', ')}; the orchestrator's is ${names.join(', ')}`);
  }
  for (const row of page.rows) {
    const action = core.find((a) => a.name === row.name);
    if (action && action.touches !== row.touches) {
      found.push(`${row.name} ${action.touches ? 'touches' : 'does not touch'} the world; the table says ${row.touches ? 'Yes' : 'No'}`);
    }
  }
  if (page.refusal.join() !== names.join()) {
    found.push(`the quoted refusal lists ${page.refusal.join(', ')}; the orchestrator's is ${names.join(', ')}`);
  }
  return found;
}

async function source() {
  if (process.env.AEGIS_WORKFLOW_RS) return readFileSync(process.env.AEGIS_WORKFLOW_RS, 'utf8');
  const answer = await fetch(SOURCE_URL);
  if (!answer.ok) throw new Error(`${SOURCE_URL} answered ${answer.status}`);
  return answer.text();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const core = coreActions(await source());
    if (core.length === 0) throw new Error("the orchestrator's source lists no action");
    const page = pageActions(readFileSync(path.join(root, PAGE), 'utf8'));
    const found = differences(core, page);
    for (const line of found) console.log(`${PAGE}: ${line}`);
    if (found.length > 0) process.exit(1);
    console.log(`${PAGE}: the Action table matches the orchestrator's ${core.length} actions`);
  } catch (e) {
    console.log(`action table check: ${e.message}`);
    process.exit(1);
  }
}
