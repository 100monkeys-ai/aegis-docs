// Every YAML example in the docs carries a mark saying what it is, and the
// examples can be read out by page and line (AEGIS ITEM-349). That no reader
// sees a mark is scripts/example-marks.test.mjs.
//
// Usage: npm run scripts:test   (after npm ci: it reads YAML with the yaml package)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { examplesOf, readDocs } from './examples.mjs';

const page = (fence, ...yaml) => ['Text.', '', fence, ...yaml, '```', ''].join('\n');
const faultOf = (fence, ...yaml) => examplesOf(page(fence, ...yaml)).faults.map((fault) => fault.why).join('; ');

const WORKFLOW = [
  'apiVersion: 100monkeys.ai/v1',
  'kind: Workflow',
  'metadata: { name: build }',
  'spec:',
  '  initial_state: BUILD',
  '  states:',
  '    BUILD: { kind: ContainerRun, transitions: [{ condition: always, target: DONE }] }',
  '    DONE: { kind: Action, transitions: [] }',
];

test('every example in the docs says what it is, and is that', () => {
  const { examples, faults } = readDocs();
  assert.deepEqual(
    faults.map(({ page: file, line, why }) => `${file}:${line}: ${why}`),
    [],
  );
  assert.ok(examples.length > 250, `only ${examples.length} examples were read`);
});

test('an example is read out with its page line, its mark and its text', () => {
  const read = examplesOf(page('```yaml example=workflow', ...WORKFLOW));
  assert.deepEqual(read, {
    examples: [{ line: 4, kind: 'workflow', reason: null, text: `${WORKFLOW.join('\n')}\n` }],
    faults: [],
  });
});

test('an example inside a list or with CRLF line ends is read as it is shown', () => {
  const indented = [
    '1. Do this:',
    '',
    '   ```yaml example=excerpt reason="part of an agent manifest"',
    '   tools:',
    '     - fs.read',
    '   ```',
  ];
  const { examples, faults } = examplesOf(indented.join('\r\n'));
  assert.deepEqual(faults, []);
  assert.deepEqual(examples, [
    { line: 4, kind: 'excerpt', reason: 'part of an agent manifest', text: 'tools:\n  - fs.read\n' },
  ]);
});

test('an example with no mark, an unknown one or no reason is refused', () => {
  assert.match(faultOf('```yaml', 'tools: []'), /does not say what it is/);
  assert.match(faultOf('```yaml example=workflw', 'tools: []'), /example=workflw is no mark/);
  assert.match(faultOf('```yaml example=excerpt', 'tools: []'), /needs reason=/);
  assert.match(faultOf('```yaml example=other reason=""', 'tools: []'), /needs reason=/);
  // Other languages carry none.
  assert.equal(faultOf('```bash', 'aegis status'), '');
});

test('an example that is not what its mark says is refused', () => {
  assert.match(faultOf('```yaml example=agent', ...WORKFLOW), /no whole Agent/);
  assert.match(faultOf('```yaml example=workflow', ...WORKFLOW.slice(0, -1)), /no state DONE/);
  assert.match(faultOf('```yaml example=workflow-states', 'tools: []'), /no map of states/);
  assert.match(faultOf('```yaml example=workflow-states', 'states: { A: { kind: System } }'), /state A has no kind/);
  assert.match(faultOf('```yaml example=workflow', 'spec: ['), /does not parse/);
});

test('a whole file or a state cannot pass as an excerpt', () => {
  const excerpt = '```yaml example=excerpt reason="part of a workflow manifest"';
  assert.match(faultOf(excerpt, ...WORKFLOW), /mark it example=workflow/);
  assert.match(faultOf(excerpt, 'BUILD: { kind: ContainerRun }'), /mark it example=workflow-states/);
  // One field shown two ways, one under the other.
  assert.equal(faultOf(excerpt, 'completion: all_succeed', 'completion: any_succeed'), '');
});
