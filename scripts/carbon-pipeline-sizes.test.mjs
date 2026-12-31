// What aegis-docs-ci asks of the server it lands on (zaru ITEM-1939).
//
// AEGIS gives a step to whichever server's worker asks first. Three of our
// four servers have 2 CPUs and 7 GB and also run production, so the steps that
// can run at one time must together fit beside it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The most the steps that can run at one time may ask for together.
const MOST_MEMORY_MIB = 4096;
const MOST_CPU_MILLICORES = 2000;

const workflow = () =>
  parse(readFileSync(path.join(root, '.carbon/pipelines/aegis-docs-ci.yaml'), 'utf8')).spec.spec;
const states = () => workflow().states;

const mebibytes = (memory) => {
  const found = /^(\d+)(Mi|Gi)$/.exec(memory ?? '');
  assert.ok(found, `memory '${memory}' is not a number of Mi or Gi`);
  return Number(found[1]) * (found[2] === 'Gi' ? 1024 : 1);
};

// The states `name` waits for, directly or through others.
const waitsFor = (all, name) => {
  const found = new Set();
  const pending = [...(all[name].needs ?? [])];
  while (pending.length > 0) {
    const next = pending.pop();
    if (found.has(next)) continue;
    found.add(next);
    pending.push(...(all[next].needs ?? []));
  }
  return found;
};

// Every set of steps that can run at one time: none waits for another.
const together = (all) => {
  let sets = [[]];
  for (const name of Object.keys(all).filter((n) => all[n].kind === 'ContainerRun')) {
    const joined = sets
      .filter((set) => set.every((o) => !waitsFor(all, name).has(o) && !waitsFor(all, o).has(name)))
      .map((set) => [...set, name]);
    sets = [...sets, ...joined];
  }
  return sets;
};

test('the ci steps never ask for more at one time than a small server holds beside production', () => {
  const all = states();
  for (const set of together(all)) {
    const memory = set.reduce((sum, name) => sum + mebibytes(all[name].resources?.memory), 0);
    const cpu = set.reduce((sum, name) => sum + (all[name].resources?.cpu ?? Infinity), 0);
    assert.ok(memory <= MOST_MEMORY_MIB, `${set.join(', ')} ask for ${memory} MiB together`);
    assert.ok(cpu <= MOST_CPU_MILLICORES, `${set.join(', ')} ask for ${cpu} millicores together`);
  }
});

// The hours a step waits for room count against the run, and a run that names
// no limit has six (AEGIS ADR-015, Update of 2026-12-23; zaru ITEM-1939).
test('the ci run may wait for room for hours', () => {
  assert.equal(workflow().timeout, '12h');
});

// The first lines of every step: the most memory it used, printed at its end;
// the tree, or it fails, since an empty one could pass and say nothing; and the
// number of files it sees (zaru ITEM-1341).
test('every ci step begins by saying what it saw', () => {
  const first = [
    'trap \'echo "memory-peak $(cat /sys/fs/cgroup/memory.peak || echo unknown)"\' EXIT',
    '[ -n "$(ls -A /workspace)" ] || { echo "the tree is not mounted"; exit 1; }',
    'echo "tree-files $(find /workspace ! -type d | wc -l)"',
  ].join('\n');
  for (const [name, state] of Object.entries(states())) {
    if (state.kind !== 'ContainerRun') continue;
    const script = state.command.join('\n').replace(/^set -e?u\n/, '');
    assert.ok(script.startsWith(`${first}\n`), `${name} does not`);
  }
});

// An advisory published today fails an audit with nothing broken here.
test('no ci step waits for the audit', () => {
  const all = states();
  for (const name of Object.keys(all)) {
    assert.ok(!waitsFor(all, name).has('NPM_AUDIT'), `${name} waits for NPM_AUDIT`);
  }
});
