// The marks that say what each YAML example is (`example=…` on its fence)
// are for the examples check, and no reader sees one: a code block shows
// only its text, and the Markdown the site serves has them taken out (AEGIS
// ITEM-349).
//
// Usage: npm run scripts:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withoutExampleMarks } from '../lib/example-marks.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('no reader sees a mark, and nothing else on the page changes', () => {
  assert.equal(
    withoutExampleMarks('```yaml title="a.yaml" example=excerpt reason="part of it" lineNumbers\na: 1\n```\n'),
    '```yaml title="a.yaml" lineNumbers\na: 1\n```\n',
  );
  const text = 'Write example=agent on a fence.\n\n```bash\naegis run example=agent\n```\n';
  assert.equal(withoutExampleMarks(text), text);
  const docs = path.join(root, 'content', 'docs');
  for (const name of readdirSync(docs, { recursive: true }).filter((file) => file.endsWith('.mdx'))) {
    const source = readFileSync(path.join(docs, name), 'utf8');
    assert.doesNotMatch(withoutExampleMarks(source), /^[ \t]*(`{3,}|~{3,})ya?ml.* example=/m, name);
  }
});

test('the Markdown the site serves has the marks taken out', () => {
  const source = readFileSync(path.join(root, 'lib', 'source.ts'), 'utf8');
  assert.match(source, /withoutExampleMarks\(await page\.data\.getText\('processed'\)\)/);
});
