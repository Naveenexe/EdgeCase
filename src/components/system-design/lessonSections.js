// Splits a lesson into its "## " sections so each one can be shown as its own card.
// Lines inside ``` blocks are skipped, because "##" can be a comment there.
export function splitSections(markdownText) {
  const sections = [];
  let current = { title: '', lines: [] };
  let inFence = false;

  const push = () => {
    // Put "Wrong idea" and "Correct idea" in separate paragraphs.
    const body = current.lines
      .join('\n')
      .replace(/\n(\*\*Correct idea:\*\*)/g, '\n\n$1')
      .trim();
    if (current.title || body) sections.push({ title: current.title, body });
  };

  for (const line of String(markdownText || '').split(/\r?\n/)) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const heading = inFence ? null : /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      push();
      current = { title: heading[1], lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  push();
  return sections;
}
