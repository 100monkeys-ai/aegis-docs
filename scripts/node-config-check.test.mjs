// scripts/node-config-check.mjs reads the node configuration's types from the
// orchestrator's source, and holds the pages' examples and key tables to them.
//
// Usage: npm run scripts:test   (after npm ci: it reads YAML with the yaml package)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAY_FOLLOW } from './rest-routes-check.mjs';
import { PAGES, differences, examplesOf, readTypes, report, tableKeys, unstartable } from './node-config-check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SOURCE = `
/// The manifest, e.g. { "a": 1 }
#[derive(Debug, Deserialize)]
pub struct NodeConfigManifest {
    #[serde(rename = "apiVersion")]
    pub api_version: String,
    pub kind: String,
    pub metadata: Metadata,
    pub spec: NodeConfigSpec,
}

#[derive(Debug, Deserialize)]
pub struct Metadata {
    pub name: String,
    pub labels: Option<HashMap<String, String>>,
}

#[derive(Debug, Deserialize)]
pub struct NodeConfigSpec {
    pub node: Node,
    #[serde(default)]
    pub providers: Vec<Provider>, // one for each, "in order"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub storage: Option<StorageConfig>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub image_tag: Option<String>,
    #[serde(default)]
    pub remote: RemoteServers,
    pub ca_key: Option<CaKey>,
    pub limits: Option<Limits>,
    pub harness: Option<crate::domain::harness::HarnessConfig>,
}

pub struct Node {
    pub id: String,
    #[serde(rename = "type")]
    pub node_type: NodeType,
}

#[serde(rename_all = "kebab-case")]
pub enum NodeType {
    #[default]
    Edge,
    RelayCoordinator,
}

pub struct Provider {
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

pub struct StorageConfig {
    #[serde(default = "default_backend")]
    pub backend: String,
    pub filer: Option<Filer>,
}

pub struct Filer {
    pub url: SensitiveUrl,
}

#[serde(default, deny_unknown_fields)]
pub struct Limits {
    pub per_address: usize,
}

#[serde(tag = "source", rename_all = "snake_case", deny_unknown_fields)]
pub enum CaKey {
    Transit,
    File { path: std::path::PathBuf },
}

pub struct RemoteServer {
    pub name: String,
    pub tool: Option<String>,
}

#[serde(untagged)]
enum RemoteServerEntry {
    Name(String),
    Entry(RemoteServer),
}

pub struct RemoteServers {
    names: Vec<String>,
}

fn default_backend() -> String { "local_host".to_string() }

#[cfg(test)]
mod tests {
    pub struct Node {
        pub only_in_a_test: String,
    }
}
`;

const types = readTypes(SOURCE);
const head = 'apiVersion: 100monkeys.ai/v1\nkind: NodeConfig\nmetadata:\n  name: a\n';
const fence = (text) => `\`\`\`yaml\n${text}\`\`\`\n`;
const found = (text, file = 'a.mdx') => differences(types, [{ file, text }]);
const ofSpec = (spec) => found(fence(`${head}spec:\n  node: { id: n, type: edge }\n${spec}`)).unread;

test('an example the orchestrator reads has no difference', () => {
  assert.deepEqual(
    ofSpec(
      '  providers:\n    - name: p\n      enabled: false\n  storage:\n    filer: { url: "http://f" }\n' +
        '  image_tag: null\n  remote: [github, { name: forge, tool: ground }]\n' +
        '  ca_key: { source: file, path: /k }\n  limits: { per_address: 3 }\n',
    ),
    [],
  );
});

test('a key the orchestrator does not read is named with its place', () => {
  assert.deepEqual(ofSpec('  storage:\n    fuse_daemon_address: a\n'), [
    'a.mdx:1: spec.storage.fuse_daemon_address is no key the orchestrator reads',
  ]);
  assert.deepEqual(ofSpec('  providers:\n    - { name: p, colour: red }\n'), [
    'a.mdx:1: spec.providers[0].colour is no key the orchestrator reads',
  ]);
  assert.deepEqual(ofSpec('  ca_key: { source: transit, path: /k }\n'), [
    'a.mdx:1: spec.ca_key.path is no key the orchestrator reads',
  ]);
  assert.deepEqual(ofSpec('  remote: [{ name: forge, tol: ground }]\n'), [
    'a.mdx:1: spec.remote[0].tol is no key the orchestrator reads',
  ]);
});

test('a key the orchestrator requires and an example lacks is named', () => {
  assert.deepEqual(ofSpec('  storage: { filer: {} }\n'), [
    'a.mdx:1: spec.storage.filer lacks url, which the orchestrator requires',
  ]);
  assert.deepEqual(found(fence(`${head}spec:\n  image_tag: b\n`)).unread, [
    'a.mdx:1: spec lacks node, which the orchestrator requires',
  ]);
});

test('a value of another form is named', () => {
  assert.deepEqual(ofSpec('  providers: { name: p }\n'), ['a.mdx:1: spec.providers must be a list']);
  assert.deepEqual(ofSpec('  providers: [{ name: p, enabled: "yes" }]\n'), [
    'a.mdx:1: spec.providers[0].enabled must be true or false',
  ]);
  assert.deepEqual(ofSpec('  limits: { per_address: many }\n'), [
    'a.mdx:1: spec.limits.per_address must be a whole number',
  ]);
  assert.deepEqual(ofSpec('  storage: seaweedfs\n'), ['a.mdx:1: spec.storage must be a set of keys']);
  assert.deepEqual(found(fence(`${head}spec:\n  node: { id: n, type: relay }\n`)).unread, [
    'a.mdx:1: spec.node.type is relay; the orchestrator takes edge, relay-coordinator',
  ]);
});

test('sections printed at the margin under an empty spec are read as its sections', () => {
  const text = fence(`${head}spec:\n\nnode: { id: n, type: edge }\nstorage:\n  backend: a\n  fallback: true\n`);
  assert.deepEqual(found(text).unread, [
    'a.mdx:1: spec.storage.fallback is no key the orchestrator reads',
  ]);
  assert.deepEqual(found(fence(`${head}spec:\n  # sections\n`)).unread, []);
});

test('a reference page has its excerpts read too, and an agent manifest is none', () => {
  const text = `Text.\n\n${fence('storage:\n  fallback: true\n')}${fence('spec:\n  tag: a\n')}${fence(
    '# agent.yaml\nspec:\n  task: a\n',
  )}${fence('- a: 1\n')}`;
  assert.deepEqual(found(text, PAGES[0]).unread, [
    `${PAGES[0]}:3: spec.storage.fallback is no key the orchestrator reads`,
    `${PAGES[0]}:7: spec.tag is no key the orchestrator reads`,
  ]);
  assert.deepEqual(found(text).unread, []);
});

test("a reference page's key tables name keys the orchestrator reads, in their section", () => {
  const text = [
    '### `spec.storage`',
    '',
    '| Key | Type |',
    '| --- | --- |',
    '| `backend` | string |',
    '| `filer.url` | string |',
    '| `fuse_daemon_address` | string |',
    '',
    '### `spec.image_tag`',
    '',
    '| Key | Type |',
    '| --- | --- |',
    '| `image_tag` | string |',
    '',
    '### `spec.providers`',
    '',
    '| Key | Type |',
    '| --- | --- |',
    '| `name` | string |',
    '',
    'Each `Filer` entry:',
    '',
    '| Key | Type |',
    '| --- | --- |',
    '| `url` | string |',
    '| `name` | string |',
    '',
    '## Roles',
    '',
    '| Role | Purpose |',
    '| --- | --- |',
    '| `edge` | A daemon |',
    '',
    '| Key | Type |',
    '| --- | --- |',
    '| `providers[].name` | string |',
  ].join('\n');
  assert.equal(tableKeys(text).length, 8);
  assert.deepEqual(found(text, PAGES[0]).unread, [
    `${PAGES[0]}:7: the table's key fuse_daemon_address is none the orchestrator reads`,
    `${PAGES[0]}:26: the table's key name is none the orchestrator reads`,
  ]);
  assert.deepEqual(found(text).unread, []);
});

test('a type of another file is said to be unread, and never passed', () => {
  assert.throws(() => ofSpec('  harness: { profiles: {} }\n'), /HarnessConfig/);
});

test('YAML that does not parse fails whether or not a push may follow', () => {
  const { broken, unread } = found(fence(`${head}spec: [\n`));
  assert.equal(broken.length, 1);
  assert.match(broken[0], /^a\.mdx:1: /);
  assert.deepEqual(unread, []);
  for (const mayFollow of [false, true]) assert.equal(report({ broken, unread }, mayFollow).failed, true);
});

test('a difference fails unless the push of the orchestrator may follow', () => {
  const one = { broken: [], unread: ['a.mdx:1: spec.new is no key the orchestrator reads'] };
  assert.deepEqual(report(one, false), { lines: one.unread, failed: true });
  assert.deepEqual(report(one, true), { lines: [`${one.unread[0]} (may wait for core's push)`], failed: false });
});

const started = (text) => unstartable([{ file: 'a.mdx', text }]);
const needed = '  platform: { port: 1 }\n  storage: { backend: a }\n  database: { url: b }\n';

test('an example without a section the orchestrator starts with is named', () => {
  assert.deepEqual(started(fence(`${head}spec:\n  node: { id: n, type: hybrid }\n${needed}`)), []);
  assert.deepEqual(started(fence(`${head}spec:\n  node: { id: n, type: edge }\n  database: { url: b }\n`)), [
    'a.mdx:1: spec lacks platform, without which the orchestrator does not start',
    'a.mdx:1: spec lacks storage, without which the orchestrator does not start',
  ]);
  assert.deepEqual(started(fence(`${head}spec:\n\nnode: { id: n, type: hybrid }\nplatform: {}\nstorage: {}\n`)), [
    'a.mdx:1: spec lacks database, without which the orchestrator does not start',
  ]);
});

test('an example of an edge daemon, of a relay, or of the envelope alone needs none of them', () => {
  for (const role of ['edge', 'relay-coordinator']) {
    assert.deepEqual(started(fence(`${head}spec:\n  node: { id: n, type: edge }\n  cluster: { role: ${role} }\n`)), []);
  }
  assert.deepEqual(started(fence(`${head}spec:\n  # sections\n`)), []);
  assert.deepEqual(started(fence('spec:\n  node: { id: n, type: edge }\n')), []);
});

test('an example marked as production has what a production node starts with', () => {
  const labelled = head.replace('  name: a\n', '  name: a\n  labels: { environment: Production }\n');
  const lacks = [
    'a.mdx:1: spec lacks iam, without which a production node does not start',
    'a.mdx:1: spec lacks network.tls, without which a production node does not start',
  ];
  assert.deepEqual(started(fence(`${labelled}spec:\n  node: { id: n, type: hybrid }\n${needed}`)), lacks);
  assert.deepEqual(started(fence(`${head}spec:\n  node: { id: n, type: hybrid, tags: [production] }\n${needed}`)), lacks);
  assert.deepEqual(
    started(
      fence(`${labelled}spec:\n  node: { id: n, type: hybrid }\n${needed}  iam: { realms: [] }\n  network: { tls: { cert_path: c } }\n`),
    ),
    [],
  );
});

test('the orchestrator starts with every complete example the pages show', () => {
  const docs = path.join(root, 'content/docs');
  const pages = readdirSync(docs, { recursive: true })
    .filter((name) => name.endsWith('.mdx'))
    .map((name) => ({ file: name, text: readFileSync(path.join(docs, name), 'utf8') }));
  assert.deepEqual(unstartable(pages), []);
});

test('the check itself: strict by default, and an unread source or an unknown argument never passes', () => {
  const checkout = mkdtempSync(path.join(tmpdir(), 'node-config-'));
  const check = (...args) => {
    const run = spawnSync(process.execPath, [path.join(root, 'scripts/node-config-check.mjs'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, AEGIS_ORCHESTRATOR_DIR: checkout },
    });
    return { status: run.status, text: run.stdout };
  };
  try {
    assert.equal(check(MAY_FOLLOW).status, 1);
    const file = path.join(checkout, 'orchestrator/core/src/domain/node_config.rs');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, SOURCE);
    const strict = check();
    assert.equal(strict.status, 1);
    assert.match(strict.text, /is no key the orchestrator reads/);
    const waiting = check(MAY_FOLLOW);
    assert.equal(waiting.status, 0, waiting.text);
    assert.match(waiting.text, /may wait for core's push/);
    assert.equal(check('--may-folow').status, 1);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
});

test('the reference pages hold whole examples and key tables', () => {
  for (const file of PAGES) {
    const text = readFileSync(path.join(root, file), 'utf8');
    const examples = examplesOf(text, true);
    assert.ok(examples.some((example) => example.whole), file);
    assert.deepEqual(examples.filter((example) => example.error), [], file);
    assert.ok(tableKeys(text).length > 50, file);
  }
});
