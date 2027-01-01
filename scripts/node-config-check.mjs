// The node configuration the pages show is one the orchestrator reads. Its
// types are read from its source, `orchestrator/core/src/domain/node_config.rs`,
// on aegis-orchestrator's main branch, or in the checkout
// AEGIS_ORCHESTRATOR_DIR names. Most of those types ignore a key they do not
// know, so a reader who copies a wrong one gets a setting that does nothing.
//
// Read are every example with `kind: NodeConfig` on any page and, on the two
// reference pages (PAGES), each excerpt and each table whose first column is
// `Key`. Each key must be one the orchestrator reads at that place, each key it
// requires must be there, and each value must have the form it takes. The rules
// it applies after reading a file (`NodeConfigManifest::validate`) are not
// checked here.
//
// Each whole example must also have the sections the daemon ends its start
// without, which its types let a file leave out (`unstartable`).
//
// Prints each difference and exits 1 on any, and when the source or an example
// cannot be read (a check that read nothing cannot fail).
//
// With --core-push-may-follow a difference is told and does not fail the check:
// the orchestrator is pushed only after this repository's checks have passed.
// No deploy passes it.
//
// Usage: node scripts/node-config-check.mjs [--core-push-may-follow]
//        (npm run node-config:check [-- --core-push-may-follow], after npm ci)
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { MAY_FOLLOW, source } from './rest-routes-check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = 'orchestrator/core/src/domain/node_config.rs';
const DOCS = 'content/docs';

/** The pages that describe the whole configuration. */
export const PAGES = ['content/docs/reference/node-config.mdx', 'content/docs/deployment/configuration.mdx'];

const named = (name) => ({ name, of: [] });
const MANIFEST = named('NodeConfigManifest');
const SPEC = named('NodeConfigSpec');

/** The types that read themselves, each with the type it reads. */
const READ_AS = { RemoteServers: { name: 'Vec', of: [named('RemoteServerEntry')] } };

const MAPS = ['HashMap', 'BTreeMap'];
const WHOLE = /^[ui](?:8|16|32|64|128|size)$/;
const SCALAR = /^(?:bool|f32|f64|String|SensitiveString|SensitiveUrl|PathBuf|IpAddr|NonZeroUsize)$/;
const isScalar = (name) => SCALAR.test(name) || WHOLE.test(name);
const isKeyed = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Where the bracket at `open` closes. */
function closing(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) if (text[i] === '\\') i += 1;
    } else if ('([{'.includes(ch)) {
      depth += 1;
    } else if (')]}'.includes(ch)) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error("a bracket in the orchestrator's source is not closed");
}

/** `text` split at its commas that stand in no bracket. */
function parts(text) {
  const found = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) if (text[i] === '\\') i += 1;
    } else if ('([{<'.includes(ch)) {
      depth += 1;
    } else if (')]}>'.includes(ch)) {
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      found.push(text.slice(start, i));
      start = i + 1;
    }
  }
  return [...found, text.slice(start)].map((part) => part.trim()).filter(Boolean);
}

/** A type as `{ name, of }`: `Option<Vec<a::B>>` is Option of Vec of B. */
function typeOf(text) {
  const plain = text.replace(/\s+/g, '').replace(/(?:\w+::)+/g, '');
  const generic = /^(\w+)<(.+)>$/.exec(plain);
  return generic ? { name: generic[1], of: parts(generic[2]).map(typeOf) } : named(plain);
}

/** The attributes in front of a field or a variant, and what follows them. */
function attributed(part) {
  let rest = part.trim();
  let attributes = '';
  while (rest.startsWith('#[')) {
    const end = closing(rest, 1) + 1;
    attributes += rest.slice(0, end);
    rest = rest.slice(end).trim();
  }
  return { attributes, rest };
}

const renamed = (attributes) => /\brename\s*=\s*"([^"]*)"/.exec(attributes)?.[1];

/** The fields of a struct's body, by the name a file gives them. */
function fieldsIn(body, allOptional) {
  const fields = new Map();
  for (const part of parts(body)) {
    const { attributes, rest } = attributed(part);
    const field = /^(?:pub(?:\([^)]*\))?\s+)?(\w+)\s*:\s*([\s\S]+)$/.exec(rest);
    if (!field) throw new Error(`a field of the orchestrator's configuration cannot be read: ${rest}`);
    if (/\bflatten\b/.test(attributes)) throw new Error(`the field ${field[1]} is flattened, which this check cannot read`);
    if (/\bskip(?:_deserializing)?\b/.test(attributes)) continue;
    const type = typeOf(field[2]);
    const required = !allOptional && type.name !== 'Option' && !/\bdefault\b/.test(attributes);
    fields.set(renamed(attributes) ?? field[1], { type, required });
  }
  return fields;
}

const CASES = {
  lowercase: (name) => name.toLowerCase(),
  snake_case: (name) => name.replace(/(?!^)([A-Z])/g, '_$1').toLowerCase(),
  'kebab-case': (name) => name.replace(/(?!^)([A-Z])/g, '-$1').toLowerCase(),
};

/**
 * The structs and enums `source` declares outside its tests, by name. A
 * variant's own fields are a struct named `<enum>::<variant>`.
 */
export function readTypes(source) {
  const tests = source.search(/^#\[cfg\(test\)\]/m);
  const text = (tests < 0 ? source : source.slice(0, tests)).replace(/\/\/.*$/gm, '').replace(/\n\s*\n/g, '\n');
  const types = new Map();
  for (const found of text.matchAll(/((?:^#\[.*\]\n)*)^(?:pub )?(struct|enum) (\w+) \{/gm)) {
    const [whole, attributes, kind, name] = found;
    const open = found.index + whole.length - 1;
    const body = text.slice(open + 1, closing(text, open));
    if (kind === 'struct') {
      types.set(name, { fields: fieldsIn(body, /#\[serde\(.*\bdefault\b/.test(attributes)) });
      continue;
    }
    const rule = /\brename_all\s*=\s*"([^"]*)"/.exec(attributes)?.[1];
    if (rule && !CASES[rule]) throw new Error(`the names of ${name} are written in ${rule}, which this check cannot read`);
    const variants = parts(body).map((part) => {
      const { attributes: own, rest } = attributed(part);
      const variant = /^\w+/.exec(rest)[0];
      const data = rest.slice(variant.length).trim();
      const called = renamed(own) ?? (rule ? CASES[rule](variant) : variant);
      if (data.startsWith('(')) return { name: called, type: typeOf(data.slice(1, closing(data, 0)).replace(/,\s*$/, '')) };
      if (!data.startsWith('{')) return { name: called };
      const type = `${name}::${variant}`;
      types.set(type, { fields: fieldsIn(data.slice(1, closing(data, 0)), false) });
      return { name: called, type: named(type) };
    });
    types.set(name, {
      variants,
      tag: /\btag\s*=\s*"([^"]*)"/.exec(attributes)?.[1],
      untagged: /\buntagged\b/.test(attributes),
    });
  }
  return types;
}

/** `type` without its Option and Box, and as the type it is read as. */
function bare(type) {
  if (READ_AS[type.name]) return READ_AS[type.name];
  return type.name === 'Option' || type.name === 'Box' ? bare(type.of[0]) : type;
}

function declared(types, name) {
  const found = types.get(name);
  if (!found) throw new Error(`the pages name keys of ${name}, which ${SOURCE} does not declare`);
  return found;
}

/** The type of `key` in `type`, looking through its lists, or undefined. */
function lookup(types, type, key) {
  const plain = bare(type);
  if (plain.name === 'Vec') return lookup(types, plain.of[0], key);
  if (MAPS.includes(plain.name)) return plain.of[1];
  if (isScalar(plain.name)) return undefined;
  const { fields, variants, tag, untagged } = declared(types, plain.name);
  if (fields) return fields.get(key)?.type;
  if (key === tag) return named('String');
  if (!tag && !untagged) return variants.find((variant) => variant.name === key)?.type;
  for (const variant of variants) {
    const found = variant.type && lookup(types, variant.type, key);
    if (found) return found;
  }
  return undefined;
}

const within = (at, key) => (at ? `${at}.${key}` : key);
const unknownKey = (at) => `${at} is no key the orchestrator reads`;

/** Where the set of keys `value` is not what `fields` takes. */
function misreadFields(types, fields, value, at) {
  const found = Object.entries(value).flatMap(([key, held]) => {
    const field = fields.get(key);
    return field ? misread(types, field.type, held, within(at, key)) : [unknownKey(within(at, key))];
  });
  for (const [key, { required }] of fields) {
    if (required && !(key in value)) found.push(`${at || 'the file'} lacks ${key}, which the orchestrator requires`);
  }
  return found;
}

/** Where `value`, at `at` in an example, is not what `type` takes. */
function misread(types, type, value, at) {
  if (value === null) return type.name === 'Option' ? [] : [`${at} has no value`];
  const plain = bare(type);
  const { name, of } = plain;
  if (name === 'Vec') {
    if (!Array.isArray(value)) return [`${at} must be a list`];
    return value.flatMap((held, i) => misread(types, of[0], held, `${at}[${i}]`));
  }
  if (MAPS.includes(name)) {
    if (!isKeyed(value)) return [`${at} must be a set of keys`];
    return Object.entries(value).flatMap(([key, held]) => misread(types, of[1], held, within(at, key)));
  }
  if (name === 'bool') return typeof value === 'boolean' ? [] : [`${at} must be true or false`];
  if (WHOLE.test(name) || name === 'NonZeroUsize') return Number.isInteger(value) ? [] : [`${at} must be a whole number`];
  if (name === 'f32' || name === 'f64') return typeof value === 'number' ? [] : [`${at} must be a number`];
  if (isScalar(name)) return typeof value === 'object' ? [`${at} must be one value`] : [];
  const { fields, variants, tag, untagged } = declared(types, name);
  if (fields) return isKeyed(value) ? misreadFields(types, fields, value, at) : [`${at} must be a set of keys`];
  if (untagged) {
    const alike = variants.filter((variant) => variant.type && types.has(variant.type.name) === isKeyed(value));
    const tried = alike.map((variant) => misread(types, variant.type, value, at));
    if (tried.length === 0) return [`${at} has a form the orchestrator does not take`];
    return tried.find((found) => found.length === 0) ?? tried[0];
  }
  const taken = (given) => `is ${given}; the orchestrator takes ${variants.map((variant) => variant.name).join(', ')}`;
  if (tag) {
    if (!isKeyed(value)) return [`${at} must be a set of keys`];
    const { [tag]: given, ...rest } = value;
    const variant = variants.find((one) => one.name === given);
    if (!variant) return [`${within(at, tag)} ${taken(given)}`];
    return misreadFields(types, variant.type ? declared(types, variant.type.name).fields : new Map(), rest, at);
  }
  if (!isKeyed(value)) {
    return variants.some((variant) => variant.name === value && !variant.type) ? [] : [`${at} ${taken(value)}`];
  }
  return Object.entries(value).flatMap(([key, held]) => {
    const variant = variants.find((one) => one.name === key && one.type);
    return variant ? misread(types, variant.type, held, within(at, key)) : [unknownKey(within(at, key))];
  });
}

/**
 * The examples of a page, each with the line of its fence and its value, or
 * the error of its YAML. `whole` is one with `kind: NodeConfig`; a reference
 * page's others are excerpts, but for an agent's manifest.
 */
export function examplesOf(text, reference) {
  const lines = text.split(/\r?\n/);
  const found = [];
  for (let i = 0; i < lines.length; i += 1) {
    const open = /^(\s*)(`{3,})(\S*)/.exec(lines[i]);
    if (!open) continue;
    const line = i + 1;
    const body = [];
    for (i += 1; i < lines.length && lines[i].trim() !== open[2]; i += 1) {
      body.push(lines[i].startsWith(open[1]) ? lines[i].slice(open[1].length) : lines[i]);
    }
    if (!/^ya?ml$/.test(open[3])) continue;
    const example = body.join('\n');
    const whole = /^kind: NodeConfig\b/m.test(example);
    if (!whole && (!reference || example.startsWith('# agent.yaml'))) continue;
    try {
      found.push({ line, whole, value: parse(example) });
    } catch (e) {
      found.push({ line, whole, error: e.message.split('\n')[0] });
    }
  }
  return found;
}

/** Where an example is not what the orchestrator takes. */
function misreadExample(types, { whole, value }) {
  const spec = declared(types, SPEC.name).fields;
  const each = (fields, held, at) =>
    Object.entries(held).flatMap(([key, one]) =>
      fields.has(key) ? misread(types, fields.get(key).type, one, within(at, key)) : [unknownKey(within(at, key))],
    );
  if (!whole) {
    // An excerpt leaves other sections out, so none is missing. A list is
    // entries of a section the text names.
    if (!isKeyed(value)) return [];
    return each(spec, isKeyed(value.spec) ? value.spec : value, 'spec');
  }
  if (value.spec !== null) return misread(types, MANIFEST, value, '');
  // Under an empty `spec:` a page prints the sections at the margin, or none.
  const envelope = declared(types, MANIFEST.name).fields;
  const { spec: _, ...rest } = value;
  const split = (inside) => Object.fromEntries(Object.entries(rest).filter(([key]) => envelope.has(key) === inside));
  const sections = split(false);
  const found = each(envelope, split(true), '');
  return Object.keys(sections).length > 0 ? [...found, ...misread(types, SPEC, sections, 'spec')] : found;
}

/**
 * The keys in the first column of a page's tables headed `Key`, each with its
 * line, the section its heading names (`### \`spec.storage\``) and the entry
 * the text before the table names ("Each `capabilities` entry").
 */
export function tableKeys(text) {
  const found = [];
  let section = [];
  let entry;
  let table = false;
  let example = false;
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (line.trimStart().startsWith('```')) example = !example;
    if (example) continue;
    const heading = /^#{2,3} (?:`spec\.([\w.]+)`)?/.exec(line);
    if (heading) {
      section = heading[1]?.split('.') ?? [];
      entry = undefined;
    }
    entry = /^Each `(\w+)` entry/.exec(line)?.[1] ?? entry;
    if (!line.startsWith('|')) table = false;
    else if (/^\| *Key *\|/.test(line)) table = true;
    const key = table && /^\| *`([\w.[\]]+)` *\|/.exec(line)?.[1];
    if (key) found.push({ line: i + 1, section, entry, key });
  }
  return found;
}

/** Whether the orchestrator reads a table's key in its section, or as the section. */
function reads(types, { section, entry, key }) {
  const follow = (from, keys) => keys.reduce((type, one) => type && lookup(types, type, one), from);
  const own = follow(SPEC, section);
  const part = entry && own && (lookup(types, own, entry) ?? (types.has(entry) ? named(entry) : undefined));
  const starts = part ? [part] : [own, follow(SPEC, section.slice(0, -1)), SPEC];
  return starts.some((start) => start && follow(start, key.replaceAll('[]', '').split('.')));
}

/**
 * What is wrong on `pages`, each `{ file, text }`: `broken` names the examples
 * whose YAML cannot be read, `unread` every difference from the orchestrator.
 */
export function differences(types, pages) {
  const broken = [];
  const unread = [];
  for (const { file, text } of pages) {
    const reference = PAGES.includes(file);
    for (const example of examplesOf(text, reference)) {
      const at = `${file}:${example.line}: `;
      if (example.error) broken.push(at + example.error);
      else unread.push(...misreadExample(types, example).map((found) => at + found));
    }
    for (const row of reference ? tableKeys(text) : []) {
      if (!reads(types, row)) unread.push(`${file}:${row.line}: the table's key ${row.key} is none the orchestrator reads`);
    }
  }
  return { broken, unread };
}

/**
 * The sections `start_daemon` (cli/src/daemon/server.rs) ends its start
 * without, what it asks of a node marked as production beside them, and the
 * cluster roles whose daemons start without any of these.
 */
const AT_START = ['platform', 'storage', 'database'];
const IN_PRODUCTION = ['iam', 'network.tls'];
const OTHER_START = ['edge', 'relay-coordinator'];

/** Each whole example of `pages` the orchestrator would not start with, and the section it lacks. */
export function unstartable(pages) {
  const found = [];
  for (const { file, text } of pages) {
    for (const { line, whole, value } of examplesOf(text, false)) {
      if (!whole || !isKeyed(value)) continue;
      // Under an empty `spec:` a page prints the sections at the margin. With
      // no node there either, the example shows the envelope alone.
      const spec = value.spec ?? value;
      if (!isKeyed(spec) || !spec.node || OTHER_START.includes(spec.cluster?.role)) continue;
      const marks = [value.metadata?.labels?.environment, ...(spec.node.tags ?? [])];
      const production = marks.some((mark) => String(mark).toLowerCase() === 'production');
      const lacks = (key) => key.split('.').reduce((held, one) => held?.[one], spec) == null;
      const name = (keys, node) => {
        for (const key of keys.filter(lacks)) found.push(`${file}:${line}: spec lacks ${key}, without which ${node} does not start`);
      };
      name(AT_START, 'the orchestrator');
      if (production) name(IN_PRODUCTION, 'a production node');
    }
  }
  return found;
}

/** What the check prints of `differences`, and whether it fails. */
export function report({ broken, unread }, mayFollow) {
  return {
    lines: [...broken, ...unread.map((found) => (mayFollow ? `${found} (may wait for core's push)` : found))],
    failed: broken.length > 0 || (unread.length > 0 && !mayFollow),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const given = process.argv.slice(2);
    const unknown = given.filter((argument) => argument !== MAY_FOLLOW);
    if (unknown.length > 0) throw new Error(`unknown argument ${unknown.join(' ')}`);
    const types = readTypes(await source(SOURCE));
    const pages = readdirSync(path.join(root, DOCS), { recursive: true })
      .filter((name) => name.endsWith('.mdx'))
      .sort()
      .map((name) => ({ file: `${DOCS}/${name}`, text: readFileSync(path.join(root, DOCS, name), 'utf8') }));
    for (const file of PAGES) {
      const page = pages.find((one) => one.file === file);
      if (!page || tableKeys(page.text).length === 0 || !examplesOf(page.text, true).some((example) => example.whole)) {
        throw new Error(`${file} shows no node configuration`);
      }
    }
    const found = differences(types, pages);
    found.broken.push(...unstartable(pages));
    const { lines, failed } = report(found, given.includes(MAY_FOLLOW));
    for (const line of lines) console.log(line);
    if (failed) process.exit(1);
    if (lines.length === 0) console.log('the node configuration the pages show is what the orchestrator reads');
  } catch (e) {
    console.log(`node configuration check: ${e.message}`);
    process.exit(1);
  }
}
