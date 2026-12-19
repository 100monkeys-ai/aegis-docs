// The identifier check lists the tree from the directory, not from git: it
// runs in a copy with no .git (as Carbon materializes one), honours each
// .gitignore for its own directory, and still fails on a real identifier.
//
// Usage: npm run scripts:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./identifier-check.mjs', import.meta.url));

// Real identifiers to plant, put together here so this file holds none of
// them as written: the identifier check reads this file too.
const real = {
  person: ['jes', 'hua'].join(''),
  email: ['someone@', '100monkeys', '.ai'].join(''),
  host: ['10', '121', '0', '4'].join('.'),
  tenant: ['t', '0b1c2d3e', '4f5a', '4b6c', '8d7e', '9f0a1b2c3d4e'].join('-'),
};

// A tree with the check at scripts/, as the repository holds it, and the
// files given; no .git.
const tree = (files) => {
  const root = mkdtempSync(path.join(tmpdir(), 'identifier-check-'));
  mkdirSync(path.join(root, 'scripts'));
  copyFileSync(script, path.join(root, 'scripts', 'identifier-check.mjs'));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
};

const run = (root) => {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'identifier-check.mjs')], {
    cwd: root,
    encoding: 'utf8',
    // No repository above the tree either: git, if anything asked it, finds none.
    env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(root) },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};

test('passes in a directory with no .git, reading the tree less what .gitignore names', (t) => {
  const root = tree({
    '.gitignore': '/node_modules\n.source\n/out/\n*.log\n!keep.log\n',
    'content/docs/index.mdx': 'Reach the host at 192.0.2.10 as admin@example.com.\n',
    'content/docs/keep.log': 'kept\n',
    'content/docs/drop.log': `Mail ${real.email}\n`,
    'node_modules/pkg/index.js': `${real.person}\n`,
    'lib/.source/gen.ts': `${real.person}\n`,
    'out/index.html': `${real.host}\n`,
    'lib/out/page.ts': 'export const page = 1;\n',
    '.carbon/.gitignore': '*\n',
    '.carbon/materialized.json': `{"workspace": "${real.tenant}"}\n`,
    'package-lock.json': `{"author": "${real.person}"}\n`,
  });
  symlinkSync('content/docs/index.mdx', path.join(root, 'LINK.mdx'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(existsSync(path.join(root, '.git')), false);

  const r = run(root);

  assert.equal(r.status, 0, r.out);
  // .gitignore, index.mdx, keep.log, lib/out/page.ts (out/ is anchored), LINK.mdx.
  assert.match(r.out, /identifier check: 5 files, no real identifier/);
});

test('fails on a real identifier planted in a directory with no .git, naming file and line', (t) => {
  const root = tree({
    'content/docs/index.mdx': `An example.\nWrite to ${real.email} for access.\n`,
    'nested/.gitignore': 'secret.txt\n',
    'nested/secret.txt': `${real.person}\n`,
    'nested/deeper/secret.txt': `${real.person}\n`,
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const r = run(root);

  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /content\/docs\/index\.mdx:2: our email address: @100monkeys\.ai/);
  // A pattern without a slash matches at any depth below its .gitignore.
  assert.doesNotMatch(r.out, /secret\.txt/);
  assert.match(r.out, /1 real identifier\(s\) in 2 files/);
});

test('fails when it finds no file, since a check that read nothing cannot fail', (t) => {
  const root = tree({});
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const r = run(root);

  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /found no file here; nothing was checked/);
});
