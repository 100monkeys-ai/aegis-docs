/**
 * `markdown` without the marks that say what each YAML example is
 * (scripts/examples.mjs): they are for the check, not for a reader. A
 * fence's other words stay.
 */
export function withoutExampleMarks(markdown: string): string {
  return markdown.replace(
    /^([ \t]*(?:`{3,}|~{3,})ya?ml\b[^\n]*?)[ \t]+example=[^\s]+(?:[ \t]+reason="[^"\n]*")?/gm,
    '$1',
  );
}
