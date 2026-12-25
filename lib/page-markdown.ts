/**
 * The Markdown of one docs page, as the llms routes serve it: its title as
 * the first heading, then its text. Most sources open with the title as a
 * heading of their own, and that heading is left out here, as the page
 * template leaves it out in a browser.
 */
export function pageMarkdown(title: string, text: string): string {
  let fence = '';
  const lines = text.split('\n').filter((line) => {
    const mark = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark) {
      if (!fence) fence = mark[1];
      else if (mark[1].startsWith(fence) && !mark[2].trim()) fence = '';
      return true;
    }
    if (fence) return true;
    // Fumadocs writes a heading's id after its words: `# Title [#title]`.
    const heading = /^# (.+?)(?: \[#[^\]\s]+\])?\s*$/.exec(line);
    return heading?.[1].trim() !== title.trim();
  });
  return `# ${title}\n\n${lines.join('\n').replace(/^\n+/, '')}`;
}
