// Every `aegis.edge.*` name a page uses is a tool that the tool references
// document. The orchestrator knows no role or scope of that form, so a name
// that is no tool tells a reader to ask for a permission that opens nothing.
//
// Usage: npm run scripts:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const docs = fileURLToPath(new URL('../content/docs', import.meta.url));
const REFERENCES = ['reference/builtin-tools.mdx', 'reference/mcp-tool-reference.mdx'];

// A name, or a family written `aegis.edge.fleet.*`. The launchd file
// `io.aegis.edge.plist` is neither.
const NAME = /(?<![\w.])aegis\.edge\.([a-z_]+(?:\.[a-z_]+)*)(\.\*)?/g;

/** The edge tools a reference page documents: its headings and table rows. */
const documented = (text) =>
  [...text.matchAll(/^(?:### |\| )`(aegis\.edge\.[a-z_.]+)`/gm)].map((m) => m[1]);

/** The names in `text` that are neither a tool nor a family of tools. */
const unknown = (text, tools) =>
  [...text.matchAll(NAME)]
    .filter(([, name, family]) => {
      const full = `aegis.edge.${name}`;
      return family ? ![...tools].some((tool) => tool.startsWith(`${full}.`)) : !tools.has(full);
    })
    .map((m) => m[0]);

const tools = new Set(REFERENCES.flatMap((page) => documented(readFileSync(path.join(docs, page), 'utf8'))));

test('the tool references document the edge tools', () => {
  for (const tool of ['aegis.edge.host.update', 'aegis.edge.fleet.invoke', 'aegis.edge.facts']) {
    assert.ok(tools.has(tool), `${tool} is in neither ${REFERENCES.join(' nor ')}`);
  }
});

test('a name that is no tool is found, and a tool, a family and a file name are not', () => {
  const known = new Set(['aegis.edge.fleet.invoke']);
  const text = 'aegis.edge.fleet.invoke, aegis.edge.fleet.*, io.aegis.edge.plist, aegis.edge.hosts.read, aegis.edge.fleet.{read,manage}';
  assert.deepEqual(unknown(text, known), ['aegis.edge.hosts.read', 'aegis.edge.fleet']);
});

test('every aegis.edge name on a page is a documented tool', () => {
  const pages = readdirSync(docs, { recursive: true }).filter((name) => name.endsWith('.mdx')).sort();
  assert.ok(pages.length > 0, 'found no page; nothing was checked');
  const found = pages.flatMap((page) =>
    readFileSync(path.join(docs, page), 'utf8')
      .split('\n')
      .flatMap((line, index) => unknown(line, tools).map((name) => `${page}:${index + 1}: ${name}`)),
  );
  assert.deepEqual(found, []);
});
