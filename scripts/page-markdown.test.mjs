// The Markdown the site serves for a docs page (/llms.mdx/docs/… and
// /llms-full.txt) names the page once. The route adds the title, and most
// sources open with the same words as a heading.
//
// Usage: npm run scripts:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageMarkdown } from '../lib/page-markdown.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('a heading that repeats the title is left out', () => {
  assert.equal(
    pageMarkdown('Backup & Restore', '# Backup & Restore [#backup--restore]\n\nText.\n\n## Next [#next]\n'),
    '# Backup & Restore\n\nText.\n\n## Next [#next]\n',
  );
  assert.equal(pageMarkdown('Agents', '# Agents\n\nText.\n'), '# Agents\n\nText.\n');
});

test('it is left out below a note that stands above it', () => {
  const served = pageMarkdown('Getting Started', 'A note.\n\n# Getting Started [#getting-started]\n\nText.\n');
  assert.equal(served.match(/Getting Started/g)?.length, 1);
  assert.match(served, /^# Getting Started\n\nA note\.\n+Text\.\n$/);
});

test('a heading with other words stays, and so does a comment in a code block', () => {
  const other = '# Agents [#agents]\n\nText.\n';
  assert.equal(pageMarkdown('What are Agents?', other), `# What are Agents?\n\n${other}`);
  const code = '```bash\n# Agents\naegis agent list\n```\n';
  assert.equal(pageMarkdown('Agents', code), `# Agents\n\n${code}`);
});

test('the routes serve a page through pageMarkdown', () => {
  const source = readFileSync(path.join(root, 'lib', 'source.ts'), 'utf8');
  assert.match(source, /return pageMarkdown\(page\.data\.title, processed\);/);
});
