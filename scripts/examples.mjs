// Every YAML example in the docs says what it is, on its opening fence, so
// that the parser that will read it can check it (AEGIS ITEM-349):
//
//   ```yaml example=workflow
//   ```yaml example=excerpt reason="part of an agent manifest"
//
// A mark is one of:
// - a complete file, by what reads it: workflow, agent, node-config,
//   host-state, provider-state, runtime-registry or gateway-config;
// - workflow-states: states of a workflow, as a map of them, under `states:`
//   or in a manifest. A state they point to may be missing;
// - excerpt: a part of one of those files, with the reason it is no whole;
// - other: a file of another program, with the reason saying which.
//
// A reader never sees a mark: the page's code block does not show the words
// after the language, and the Markdown the site serves has them taken out
// (lib/example-marks.ts).
//
// Reads every content/docs/**/*.mdx page and prints every fault as
// file:line: a YAML block with no mark, a mark that is none of these, YAML
// that does not parse, and a block that is not what its mark says. Exits 1
// on any, and on finding no example at all (a check that read nothing cannot
// fail). With a file named, it also writes every example there as JSON:
// [{page, line, kind, reason, text}], `line` being the example's first.
//
// It knows no field of any manifest: those are core's to check.
//
// Usage: node scripts/examples.mjs [examples.json]   (npm run examples:check)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The marks of a complete file, and the `kind` each file says. */
export const COMPLETE = {
  workflow: 'Workflow',
  agent: 'Agent',
  'node-config': 'NodeConfig',
  'host-state': 'HostState',
  'provider-state': 'ProviderState',
  'runtime-registry': 'RuntimeRegistry',
  'gateway-config': 'SealGatewayConfig',
};
const PARTIAL = ['workflow-states', 'excerpt', 'other'];
const MARKS = [...Object.keys(COMPLETE), ...PARTIAL];

const STATE_KINDS = new Set([
  'Agent',
  'Action',
  'Human',
  'ParallelAgents',
  'ContainerRun',
  'ParallelContainerRun',
  'image.build',
  'Subworkflow',
]);

const isMap = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every fenced block of `source`: the line of its first line of text, the words on its fence, and its text. */
export function fences(source) {
  const lines = source.split(/\r?\n/);
  const found = [];
  for (let at = 0; at < lines.length; at += 1) {
    const open = /^([ \t]*)(`{3,}|~{3,})([^`]*)$/.exec(lines[at]);
    if (!open) continue;
    const [, indent, fence, info] = open;
    const close = new RegExp(`^[ \\t]*${fence[0]}{${fence.length},}[ \\t]*$`);
    let end = at + 1;
    while (end < lines.length && !close.test(lines[end])) end += 1;
    const text = lines
      .slice(at + 1, end)
      .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart()))
      .join('\n');
    found.push({ line: at + 2, info: info.trim(), text: `${text}\n` });
    at = end;
  }
  return found;
}

/** The states `value` holds: `spec.states`, `states`, or a map that is nothing but states; null when it holds none. */
function statesOf(value) {
  if (!isMap(value)) return null;
  const under = isMap(value.spec) ? value.spec : value;
  if ('states' in under) return under.states;
  const members = Object.entries(value);
  const isState = ([name, state]) => /^[A-Z][A-Z0-9_]*$/.test(name) && isMap(state) && STATE_KINDS.has(state.kind);
  return members.length > 0 && members.every(isState) ? value : null;
}

/** The mark a complete file would carry, or null. */
function completeKind(value) {
  if (!isMap(value) || !('apiVersion' in value) || !isMap(value.spec)) return null;
  return Object.keys(COMPLETE).find((mark) => COMPLETE[mark] === value.kind) ?? null;
}

/** Why the YAML `text` is not what `mark` says, or null when it is. */
function mismatch(mark, text) {
  // An excerpt may show one field several ways, one under the other.
  const documents = parseAllDocuments(text, { uniqueKeys: mark !== 'excerpt' });
  const error = documents.flatMap((document) => document.errors)[0];
  if (error) return `its YAML does not parse: ${error.message.split('\n')[0]}`;
  if (mark === 'other') return null;
  if (documents.length !== 1) return `it holds ${documents.length} documents, not one`;
  const value = documents[0].toJS();
  const states = statesOf(value);

  if (mark === 'excerpt') {
    const whole = completeKind(value);
    if (whole) return `it is a whole ${COMPLETE[whole]}: mark it example=${whole}`;
    return states ? 'it holds states of a workflow: mark it example=workflow-states' : null;
  }
  if (mark === 'workflow-states') {
    if (!isMap(states)) return 'it holds no map of states';
    const odd = Object.keys(states).find((name) => !isMap(states[name]) || !STATE_KINDS.has(states[name].kind));
    return odd ? `its state ${odd} has no kind of a state` : null;
  }

  if (completeKind(value) !== mark) return `it is no whole ${COMPLETE[mark]}: it needs apiVersion, kind and spec`;
  if (!isMap(value.metadata) || !value.metadata.name) return 'it has no metadata.name';
  if (mark !== 'workflow') return null;
  if (!isMap(states)) return 'it holds no map of states';
  const targets = Object.values(states).flatMap((state) => (state?.transitions ?? []).map((t) => t.target));
  const missing = [value.spec.initial_state, ...targets].find((name) => !(name in states));
  return missing === undefined ? null : `it has no state ${missing}: add it, or mark it example=workflow-states`;
}

/** The examples of one page's `source`, and every fault in how they are marked. */
export function examplesOf(source) {
  const examples = [];
  const faults = [];
  for (const { line, info, text } of fences(source)) {
    const [language, ...words] = info.split(/\s+/);
    if (!/^ya?ml$/i.test(language)) continue;
    const kind = words.find((word) => word.startsWith('example='))?.slice('example='.length);
    const reason = /(?:^|\s)reason="([^"]*)"/.exec(info)?.[1].trim() || null;
    const fault = (why) => faults.push({ line, why });
    if (!kind) {
      fault(`this YAML does not say what it is: add example=<mark> to its fence, one of ${MARKS.join(', ')}`);
    } else if (!MARKS.includes(kind)) {
      fault(`example=${kind} is no mark; the marks are ${MARKS.join(', ')}`);
    } else if ((kind === 'excerpt' || kind === 'other') && !reason) {
      fault(`example=${kind} needs reason="…", saying what it is a part of or whose file it is`);
    } else {
      const why = mismatch(kind, text);
      if (why) fault(`example=${kind}, but ${why}`);
      examples.push({ line, kind, reason, text });
    }
  }
  return { examples, faults };
}

/** Every page's examples and faults, each with its page. */
export function readDocs(directory = path.join(root, 'content', 'docs')) {
  const examples = [];
  const faults = [];
  const pages = readdirSync(directory, { recursive: true })
    .filter((name) => name.endsWith('.mdx'))
    .map((name) => name.split(path.sep).join('/'))
    .sort();
  for (const name of pages) {
    const page = `content/docs/${name}`;
    const read = examplesOf(readFileSync(path.join(directory, name), 'utf8'));
    examples.push(...read.examples.map((example) => ({ page, ...example })));
    faults.push(...read.faults.map((fault) => ({ page, ...fault })));
  }
  return { examples, faults };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { examples, faults } = readDocs();
  for (const { page, line, why } of faults) console.error(`${page}:${line}: ${why}`);
  if (examples.length === 0) console.error('examples check: no example was read; nothing was checked');
  if (faults.length > 0 || examples.length === 0) process.exit(1);
  if (process.argv[2]) writeFileSync(process.argv[2], `${JSON.stringify(examples, null, 2)}\n`);
  console.log(`examples check: ${examples.length} examples, each marked with what it is`);
}
