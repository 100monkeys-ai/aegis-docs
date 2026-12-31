// This repository's Carbon pipelines (zaru ITEM-1437; Carbon SCM
// specification chapter 12; Carbon Forge ADR-0216 D2 and ADR-0217 D2.2 and
// D4).
//
// .carbon/pipelines/aegis-docs-ci.yaml is .github/workflows/browser-check.yml and
// security.yml translated onto AEGIS: one inline manifest that Carbon Forge
// dispatches on every landing and every cut, and on a lane only when asked.
// .carbon/pipelines/aegis-docs-deploy.yaml is .github/workflows/deploy.yml translated
// the same way, dispatched on every cut (AEGIS ADR-149: deploys key to
// cuts). These tests read each as Carbon Forge's pipeline reader reads its
// envelope, and hold it to the translation's rules:
//
// - every job of every GitHub workflow has a state of the pipeline its
//   workflow is translated into, or is named in ON_GITHUB with the reason it
//   has none, so a job added to a workflow without its translation or its
//   reason fails here;
// - every image is pulled from our registry, pinned by digest;
// - every landing and every cut starts a ci run, a lane only when asked, and
//   every cut a deploy run;
// - the deploy ships the bytes its own browser check passed.
//
// A pipeline's name is its tree's name and its own, `<tree>-<name>`, because
// Carbon Forge defines a pipeline name once in a workspace (zaru ITEM-1437).
//
// A job's state is its id in capitals, `-` as `_`, and carries the job's own
// name, so the two runs compare job by job.
//
// Usage: npm run scripts:test   (after npm ci: it reads YAML with the yaml package)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(path.join(root, file), 'utf8');

const PIPELINES = ['aegis-docs-ci.yaml', 'aegis-docs-deploy.yaml'];

// The pipeline each GitHub workflow is translated into.
const PIPELINE_OF = {
  'browser-check.yml': 'aegis-docs-ci.yaml',
  'security.yml': 'aegis-docs-ci.yaml',
  'deploy.yml': 'aegis-docs-deploy.yaml',
};

// The GitHub jobs that stay on GitHub, each with its reason, keyed
// `<workflow file>/<job id>`.
const ON_GITHUB = {
  'security.yml/codeql':
    "GitHub's code scanning: CodeQL's analysis and its alerts are GitHub's own service, with no AEGIS counterpart to run it",
};

// The one vault path the deploy's secret is read from (AEGIS ADR-164 V4).
const PAGES_TOKEN = '((secret.cloudflare/aegis-docs-pages-deploy#token))';

// The Node line check every state that runs npm makes first.
const NODE_LINE = `test "$(node -p 'process.versions.node.split(".")[0]')" = "$(cat .nvmrc)"`;

// The browser check's steps, in browser-check.yml's order.
const CHECKS = [
  'npm run facing-text:check',
  'npm run identifier:check',
  'npm run action-table:check',
  'npm run rest-routes:check',
  'npm ci',
  'npm run node-config:check',
  'npm run scripts:test',
  'npm run build',
  'npx playwright install --with-deps chromium',
  'npm run test:browser',
];

const pipeline = (file) => {
  const doc = parse(read(`.carbon/pipelines/${file}`));
  assert.equal(typeof doc, 'object', `.carbon/pipelines/${file} is a mapping`);
  return doc;
};
const manifest = (file) => pipeline(file).spec;
const states = (file) => {
  const s = manifest(file)?.spec?.states;
  assert.equal(typeof s, 'object', `${file}'s manifest has states`);
  return s;
};
const command = (state) => (state?.command ?? []).join('\n');
const stateOfJob = (job) => job.toUpperCase().replaceAll('-', '_');
const allStates = () =>
  PIPELINES.flatMap((file) => Object.entries(states(file)).map(([name, state]) => [`${file}: ${name}`, state]));

const githubWorkflows = () => {
  const dir = path.join(root, '.github/workflows');
  return Object.fromEntries(
    readdirSync(dir)
      .filter((f) => /\.ya?ml$/.test(f))
      .sort()
      .map((f) => [f, parse(readFileSync(path.join(dir, f), 'utf8'))]),
  );
};

const envelope = (file, name, workflow) => {
  const doc = pipeline(file);
  assert.deepEqual(Object.keys(doc).sort(), ['concurrency', 'name', 'on', 'spec']);
  assert.equal(doc.name, name);
  const spec = manifest(file);
  assert.equal(spec.kind, 'Workflow');
  assert.equal(spec.metadata?.name, workflow);
  const all = states(file);
  assert.ok(Object.keys(all).includes(spec.spec?.initial_state), `${file}'s initial state is one of its states`);
  for (const [name, state] of Object.entries(all)) {
    for (const need of state.needs ?? []) {
      assert.ok(Object.keys(all).includes(need), `${file}: ${name} needs ${need}, which is no state`);
    }
  }
};

test('the pipelines are aegis-docs-ci.yaml and aegis-docs-deploy.yaml and nothing else', () => {
  assert.deepEqual(readdirSync(path.join(root, '.carbon/pipelines')).sort(), PIPELINES);
});

// Under `set -e` a command in front of `&&` may fail without ending the
// script: a step whose copy of the tree failed on one file went on in a folder
// without its files, and failed later with a sentence about another thing.
// So the copy stands on a line of its own.
test('no step copies its tree in front of &&', () => {
  for (const file of PIPELINES) {
    const hidden = read(`.carbon/pipelines/${file}`)
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('cp ') && line.includes('&&'));
    assert.deepEqual(hidden, [], file);
  }
});

test('aegis-docs-ci.yaml is the envelope Carbon Forge reads, around an inline Workflow', () => {
  envelope('aegis-docs-ci.yaml', 'aegis-docs-ci', 'aegis-docs-ci');
});

// One candidate starts the ci of every tree, and a concurrency group's name
// counts for all of them together: a name that another tree's pipeline also used
// would let one run cancel the other (zaru ITEM-1341).
test("the ci's concurrency group begins with the pipeline's own name", () => {
  const { name, concurrency } = pipeline('aegis-docs-ci.yaml');
  assert.equal(name, 'aegis-docs-ci');
  assert.ok(concurrency.group.startsWith(`${name}-`), 'the group begins with the name');
});

// A landing and the cut itself start none (zaru ITEM-1341).
test("a cut's candidate starts a ci run, unfiltered, and a lane only when asked", () => {
  const on = pipeline('aegis-docs-ci.yaml').on;
  assert.deepEqual(Object.keys(on).sort(), ['cut.prepared', 'manual']);
  for (const [event, filters] of Object.entries(on)) {
    assert.deepEqual(filters ?? {}, {}, `${event} is filtered`);
  }
});

test('every GitHub job has its state, under its own name, or a reason it stays on GitHub', () => {
  const missing = [];
  const jobs = [];
  for (const [file, wf] of Object.entries(githubWorkflows())) {
    const all = PIPELINE_OF[file] ? states(PIPELINE_OF[file]) : {};
    for (const [id, job] of Object.entries(wf.jobs ?? {})) {
      const key = `${file}/${id}`;
      jobs.push(key);
      const state = all[stateOfJob(id)];
      if (state) {
        assert.equal(state.name, job.name, `${key}'s state carries the job's name`);
        assert.equal(ON_GITHUB[key], undefined, `${key} is translated: take it out of ON_GITHUB`);
      } else if (!ON_GITHUB[key]) {
        missing.push(key);
      }
    }
  }
  assert.deepEqual(missing, [], 'GitHub jobs with no state and no reason');
  for (const key of Object.keys(ON_GITHUB)) {
    assert.ok(jobs.includes(key), `${key} is named, but no workflow has it`);
  }
});

test('every image is pulled from our registry, pinned by digest', () => {
  const refused = [];
  const walk = (v, at) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`));
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (
          k === 'image' &&
          typeof x === 'string' &&
          !x.includes('{{') &&
          !/^ghcr\.io\/100monkeys-ai\/[^@\s]+@sha256:[0-9a-f]{64}$/.test(x)
        ) {
          refused.push(`${at}.${k}: ${x}`);
        }
        walk(x, `${at}.${k}`);
      }
    }
  };
  for (const file of PIPELINES) walk(manifest(file), `${file}: spec`);
  assert.deepEqual(refused, []);
});

test('every state that runs npm first holds its image to the Node line of .nvmrc', () => {
  for (const [name, state] of allStates()) {
    const text = command(state);
    if (!/\bnpm\b|\bnpx\b/.test(text)) continue;
    assert.ok(text.includes(NODE_LINE), `${name} runs npm on an image it never checks`);
    assert.ok(text.indexOf(NODE_LINE) < text.search(/\bnpm\b|\bnpx\b/), `${name} checks the Node line after npm`);
  }
});

// The Debian image's apt reads deb.debian.org over http, on port 80, and the
// apt-debian preset admits deb.debian.org on 443 alone, as TLS (AEGIS
// ADR-169 D5): a state that runs apt, itself or through Playwright's
// --with-deps, points apt at https first (zaru ITEM-1343).
test('every state that runs apt points it at https first, as the apt-debian preset admits', () => {
  const aptOverHttps =
    "sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources";
  const refused = [];
  for (const [name, state] of allStates()) {
    const text = command(state);
    const apt = text.search(/apt-get|--with-deps/);
    if (apt < 0) continue;
    const https = text.indexOf(aptOverHttps);
    if (https < 0 || https > apt) refused.push(name);
    const egress = (state.network?.egress ?? []).map((e) => e.preset).filter(Boolean);
    assert.ok(egress.includes('apt-debian'), `${name} runs apt without the apt-debian preset`);
  }
  assert.deepEqual(refused, [], `states that run apt before \`${aptOverHttps}\``);
});

// cdn.playwright.dev sends Chromium's download on to storage.googleapis.com,
// the host of everybody's buckets, which no step may reach. The bucket of
// Chrome for Testing has a host of its own: the step sends Playwright's
// installer there and admits that host alone (zaru ITEM-1341).
test("every state that installs Playwright's browser downloads it from its own bucket's host", () => {
  const bucket = 'chrome-for-testing-public.storage.googleapis.com';
  const install =
    'PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST=http://127.0.0.1:4873 npx playwright install --with-deps chromium';
  let found = 0;
  for (const [name, state] of allStates()) {
    const text = command(state);
    if (!text.includes('npx playwright install')) continue;
    found += 1;
    const sent = text.indexOf(`q.url.replace("/builds/cft/", "https://${bucket}/")`);
    assert.ok(sent >= 0, `${name} sends no download to ${bucket}`);
    assert.ok(sent < text.indexOf(install), `${name} does not install through its own server`);
    const hosts = (state.network?.egress ?? []).map((e) => e.host).filter(Boolean);
    assert.ok(hosts.includes(bucket), `${name} does not admit ${bucket}`);
    assert.ok(!hosts.includes('storage.googleapis.com'), `${name} admits everybody's buckets`);
  }
  assert.ok(found > 0, 'a state installs a browser');
});

test('a ci run reads no secret and names no environment', () => {
  assert.doesNotMatch(read('.carbon/pipelines/aegis-docs-ci.yaml'), /\(\(secret\./);
  for (const [name, state] of Object.entries(states('aegis-docs-ci.yaml'))) {
    assert.equal(state.environment, undefined, `aegis-docs-ci.yaml: ${name} names an environment`);
  }
});

test("the browser check runs browser-check.yml's steps in its order, and keeps the screenshots", () => {
  for (const file of PIPELINES) {
    const text = command(states(file).BROWSER_CHECK);
    let at = -1;
    for (const step of CHECKS) {
      const found = text.indexOf(step, at + 1);
      assert.ok(found > at, `${file}: BROWSER_CHECK runs ${step} after the step before it`);
      at = found;
    }
    assert.match(text, /BROWSER_CHECK_SHOTS=test-results\/screenshots npm run test:browser/);
  }
  assert.deepEqual(states('aegis-docs-ci.yaml').BROWSER_CHECK.artifacts, {
    name: 'browser-check-screenshots',
    paths: ['/out/browser-check-screenshots'],
    expire_in: '14d',
  });
});

// The orchestrator is pushed from a cut, the cut comes from a green candidate,
// and the candidate runs the ci: a ci that failed until that push would never
// let it happen. A deploy waits for the push, so no page goes live before the
// routes it names.
test("the browser check passes a route that waits for the orchestrator's push, and no deploy does", () => {
  const lenient = 'npm run rest-routes:check -- --core-push-may-follow';
  assert.ok(command(states('aegis-docs-ci.yaml').BROWSER_CHECK).includes(lenient));
  const steps = (file, job) => githubWorkflows()[file].jobs[job].steps;
  assert.ok(steps('browser-check.yml', 'browser-check').some((step) => step.run === lenient));

  const strict = command(states('aegis-docs-deploy.yaml').BROWSER_CHECK);
  assert.match(strict, /npm run rest-routes:check \|\| failed=1/);
  assert.ok(!strict.includes('--core-push-may-follow'));
  const deploy = steps('deploy.yml', 'deploy');
  const check = deploy.findIndex((step) => step.run === 'npm run rest-routes:check');
  assert.ok(check >= 0, 'deploy.yml checks the routes');
  assert.equal(deploy[check].if, "steps.gate.outputs.deploy == 'true'");
  assert.ok(check > deploy.findIndex((step) => step.uses?.startsWith('actions/setup-node@')));
  assert.ok(check < deploy.findIndex((step) => step.id === 'deploy'), 'before it deploys');
});

// The same holds for a node configuration key.
test("the browser check passes a configuration key that waits for the orchestrator's push, and no deploy does", () => {
  const strict = 'npm run node-config:check';
  const lenient = `${strict} -- --core-push-may-follow`;
  assert.ok(command(states('aegis-docs-ci.yaml').BROWSER_CHECK).includes(lenient));
  const steps = (file, job) => githubWorkflows()[file].jobs[job].steps;
  assert.ok(steps('browser-check.yml', 'browser-check').some((step) => step.run === lenient));

  assert.ok(command(states('aegis-docs-deploy.yaml').BROWSER_CHECK).includes(`${strict} || failed=1`));
  const deploy = steps('deploy.yml', 'deploy');
  const check = deploy.findIndex((step) => step.run === strict);
  assert.ok(check >= 0, 'deploy.yml checks the keys');
  assert.equal(deploy[check].if, "steps.gate.outputs.deploy == 'true'");
  const install = deploy.findIndex((step) => step.run === 'npm ci --ignore-scripts');
  assert.ok(install >= 0 && install < check, 'it reads YAML with a package, so it installs first');
  assert.ok(check < deploy.findIndex((step) => step.id === 'deploy'), 'before it deploys');
});

test('aegis-docs-deploy.yaml is the envelope Carbon Forge reads, around an inline Workflow', () => {
  envelope('aegis-docs-deploy.yaml', 'aegis-docs-deploy', 'aegis-docs-deploy');
});

// GitHub deploys when a Browser Check run on main completes, and its gate
// refuses a commit that is no longer main's head. Here a taken cut deploys,
// once per cut in the order they are taken, queued behind the one before.
test('the deploy runs on every cut and nothing else, one at a time, never cancelling one', () => {
  const doc = pipeline('aegis-docs-deploy.yaml');
  assert.deepEqual(Object.keys(doc.on), ['cut.taken']);
  assert.deepEqual(doc.on['cut.taken'] ?? {}, {});
  assert.deepEqual(doc.concurrency, { group: 'deploy-pages', cancel_in_progress: false });
});

test("the deploy first renders the cut's archive commit, the commit it deploys", () => {
  assert.equal(manifest('aegis-docs-deploy.yaml').spec?.initial_state, 'RENDER');
  const render = states('aegis-docs-deploy.yaml').RENDER;
  assert.equal(render.kind, 'Action');
  assert.equal(render.action, 'archive_render');
  assert.deepEqual(render.args, { cut: '{{input.carbon_pipeline.cut}}' });
  assert.equal(states('aegis-docs-deploy.yaml').DEPLOY.env?.SHA, '{{RENDER.output.commit_sha}}');
  assert.match(command(states('aegis-docs-deploy.yaml').DEPLOY), /--commit-hash="\$SHA"/);
});

// GitHub ships the `site` artifact the browser check kept, so the bytes that
// go live are the bytes it passed. Here the same run checks the cut, keeps
// out/ as `site` on the run's volume only when every step passed, and the
// deploy ships that copy.
test('the deploy ships the out/ its own browser check passed, and nothing it built itself', () => {
  const all = states('aegis-docs-deploy.yaml');
  const check = command(all.BROWSER_CHECK);
  assert.ok(
    check.indexOf('[ "$failed" = 0 ] || exit 1') < check.indexOf('cp -a out/. /site/out/'),
    'out/ is kept only when every step passed',
  );
  assert.deepEqual(all.BROWSER_CHECK.artifacts, { name: 'site', paths: ['/site/out'], expire_in: '7d' });
  assert.ok(all.DEPLOY.needs.includes('BROWSER_CHECK'));
  assert.deepEqual(
    all.DEPLOY.volumes.find((v) => v.name === 'site'),
    { name: 'site', mount_path: '/site', read_only: true },
  );
  const deploy = command(all.DEPLOY);
  assert.match(deploy, /rm -rf out && cp -a \/site\/out out/);
  assert.doesNotMatch(deploy, /npm run build|npm ci/);
  assert.match(
    deploy,
    /npx --yes "\$WRANGLER" pages deploy out \\\n\s+--project-name=aegis-docs \\\n\s+--branch=main/,
  );
  assert.equal(all.DEPLOY.env?.WRANGLER, 'wrangler@4.176.0');
});

// What ships is installed from the registry in the run that ships it, so no
// state of the deploy keeps or restores a file between runs.
test('the deploy installs from nothing: no state of it has a cache', () => {
  const cached = Object.entries(states('aegis-docs-deploy.yaml'))
    .filter(([, state]) => 'cache' in state)
    .map(([name]) => name);
  assert.deepEqual(cached, []);
});

test('the deploy runs in production and reads the live site back', () => {
  const deploy = states('aegis-docs-deploy.yaml').DEPLOY;
  assert.equal(deploy.environment, 'production');
  assert.equal(deploy.env?.SITE_URL, 'https://docs.100monkeys.ai');
  const text = command(deploy);
  assert.match(text, /cmp -s out\/sitemap\.xml \/tmp\/sitemap\.xml/);
  assert.match(text, /<loc>/);
  const hosts = (deploy.network?.egress ?? []).map((e) => e.host).filter(Boolean);
  assert.ok(hosts.includes('api.cloudflare.com'));
  assert.ok(hosts.includes('docs.100monkeys.ai'));
});

// Whether a cut deploys is decided by Carbon Forge from the tree's migration
// record (ADR-0229 D1.3, D1.6), not by this file, so the file says both cases.
test('the deploy says what a cut does with a migration record, and what it does without one', () => {
  const header = read('.carbon/pipelines/aegis-docs-deploy.yaml')
    .split('\nname: ')[0]
    .replace(/\n# ?/g, ' ')
    .replace(/ +/g, ' ');
  for (const sentence of [
    'While the record is short of `cut_over`, a run a cut starts is a shadow: it gets no environment and no secret, and deploys nothing.',
    'A tree with no record counts as not migrating: a run a cut starts there is no shadow, and it deploys.',
  ]) {
    assert.ok(header.includes(sentence), sentence);
  }
  assert.doesNotMatch(header, /Until the cutover this file deploys nothing/);
});

// A review of a deploy may wait 72 hours, and AEGIS ends a run with no
// timeout of its own at 6 (AEGIS ADR-015, Update of 2026-12-23; zaru
// ITEM-828).
test('the deploy outlasts the review of every environment it enters', () => {
  const entered = new Set(
    Object.values(states('aegis-docs-deploy.yaml')).flatMap((s) => s.environment ?? []),
  );
  const hours = /^(\d+)h$/.exec(manifest('aegis-docs-deploy.yaml').spec?.timeout ?? '');
  assert.ok(hours, 'spec.timeout is set, in hours');
  assert.ok(Number(hours[1]) > 72 * entered.size);
});

test('the deploy names its one secret by vault path only, on the deploy alone', () => {
  const text = read('.carbon/pipelines/aegis-docs-deploy.yaml');
  const named = text.match(/\(\(secret\.[^)]*\)\)/g) ?? [];
  assert.ok(named.length > 0);
  assert.deepEqual(new Set(named), new Set([PAGES_TOKEN]));
  const all = states('aegis-docs-deploy.yaml');
  assert.equal(all.DEPLOY.env?.CLOUDFLARE_API_TOKEN, PAGES_TOKEN);
  for (const [name, state] of Object.entries(all)) {
    if (name === 'DEPLOY') continue;
    assert.doesNotMatch(JSON.stringify(state), /\(\(secret\./, `${name} reads a secret`);
    assert.equal(state.environment, undefined, `${name} names an environment`);
  }
});
