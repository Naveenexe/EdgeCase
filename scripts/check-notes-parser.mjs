import assert from 'node:assert/strict';
import {
  parseSections,
  stripMarkdown,
  slugify,
  sectionMeta
} from '../src/components/notes/parseNote.js';

let passed = 0;
let failed = 0;

function runCase(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error('  ', err.message);
    failed++;
  }
}

// Fixture 1: Left View of Binary Tree
const LEFT_VIEW_FIXTURE = `# LEFT VIEW OF BINARY TREE

### Approach
- We use Level Order Traversal (BFS).
- We use a Queue to traverse the tree level by level.
- At every level, we store only the first node.
- This gives us the leftmost node visible from the left side.

### Data Structures Used
- Queue – To perform BFS.
- ArrayList – To store the left view elements.

### Logic
1. Check if root is null. If yes, return an empty list.
2. Add the root node to the Queue.
3. Run a while loop until the Queue becomes empty.
4. Calculate the current level size using \`q.size()\`.
5. Process all nodes of the current level.
6. If \`i == 0\`, add the current node's data to the result.
7. Add the left and right children to the Queue if they are not null.
8. Repeat for all levels.

### Important Condition
\`if (i == 0)\`

This ensures that only the first node of every level is added to the result.

### Complexity
- Time Complexity: O(N) – Every node is visited once.
- Space Complexity: O(N) – Queue and result storage.`;

runCase('Fixture 1: Left View (H1 hidden, 5 sections, TOC of 5, Complexity table, pairings)', () => {
  const parsed = parseSections(LEFT_VIEW_FIXTURE, 'Left View of Binary Tree');
  assert.equal(parsed.isEmpty, false);
  assert.equal(parsed.isPlainText, false);
  assert.equal(parsed.strippedTitle, 'LEFT VIEW OF BINARY TREE');
  assert.equal(parsed.sectionLevel, 3);
  assert.equal(parsed.intro, '');
  assert.equal(parsed.sections.length, 5);
  assert.equal(parsed.toc.length, 5);

  const ids = parsed.sections.map((s) => s.id);
  assert.deepEqual(ids, [
    'approach',
    'data-structures-used',
    'logic',
    'important-condition',
    'complexity'
  ]);

  assert.equal(parsed.sections[0].icon, 'Lightbulb');
  assert.equal(parsed.sections[1].icon, 'Database');
  assert.equal(parsed.sections[2].icon, 'Settings');
  assert.equal(parsed.sections[3].icon, 'AlertCircle');
  assert.equal(parsed.sections[4].icon, 'BarChart3');

  assert.equal(parsed.sections[0].isShort, true);
  assert.equal(parsed.sections[1].isShort, true);
  assert.equal(parsed.sections[2].isShort, false);
  assert.equal(parsed.sections[3].isShort, true);
  assert.equal(parsed.sections[4].isShort, true);

  assert.ok(Array.isArray(parsed.sections[4].complexityRows));
  assert.equal(parsed.sections[4].complexityRows.length, 2);
  assert.equal(parsed.sections[4].complexityRows[0].label, 'Time Complexity');
  assert.match(parsed.sections[4].complexityRows[0].value, /O\(N\)/);
  assert.equal(parsed.sections[4].complexityRows[1].label, 'Space Complexity');

  const preview = stripMarkdown(LEFT_VIEW_FIXTURE, 'Left View of Binary Tree');
  assert.equal(preview.startsWith('Approach'), true);
  assert.equal(preview.includes('LEFT VIEW OF BINARY TREE'), false);
});

// Fixture 2: ## sections + ### inside fenced java code block
runCase('Fixture 2: ## sections with ### inside fenced Java block ignored', () => {
  const md = `## Overview
Uses sliding window.

## Code
\`\`\`java
// ### Not a heading
public int solve() {
  return 42;
}
\`\`\`

## Summary
Done.`;
  const parsed = parseSections(md, 'Sliding Window');
  assert.equal(parsed.sectionLevel, 2);
  assert.equal(parsed.sections.length, 3);
  assert.deepEqual(
    parsed.sections.map((s) => s.cleanTitle),
    ['Overview', 'Code', 'Summary']
  );
  assert.ok(parsed.sections[1].body.includes('// ### Not a heading'));
});

// Fixture 3: Note with no headings (one plain markdown card)
runCase('Fixture 3: Markdown without headings renders as one plain intro card', () => {
  const md = `Remember to check **null roots** first.
- Time: \`O(n)\`
- Space: \`O(h)\``;
  const parsed = parseSections(md, 'Checklist');
  assert.equal(parsed.isEmpty, false);
  assert.equal(parsed.isPlainText, false);
  assert.equal(parsed.sections.length, 0);
  assert.equal(parsed.toc.length, 0);
  assert.ok(parsed.intro.includes('**null roots**'));
});

// Fixture 4: Plain text with line breaks and no markdown
runCase('Fixture 4: Plain text preserves line breaks without markdown', () => {
  const txt = `First check edge cases.
Second handle base condition.
Third compare left and right subtrees.`;
  const parsed = parseSections(txt, 'Plain Note');
  assert.equal(parsed.isEmpty, false);
  assert.equal(parsed.isPlainText, true);
  assert.equal(parsed.sections.length, 0);
  assert.equal(parsed.intro, txt);
});

// Fixture 5: GFM table and task list
runCase('Fixture 5: GFM table & task list classified as markdown', () => {
  const md = `### Plan
- [x] Read problem
- [ ] Write optimal solution

| Approach | Time | Space |
| --- | --- | --- |
| Brute | O(n^2) | O(1) |
| Optimal | O(n) | O(n) |`;
  const parsed = parseSections(md, 'Two Sum');
  assert.equal(parsed.isPlainText, false);
  assert.equal(parsed.sections.length, 1);
  assert.equal(parsed.sections[0].isShort, false); // >2 column table
  assert.ok(parsed.sections[0].body.includes('- [x] Read problem'));
});

// Fixture 6: Empty note and whitespace-only note
runCase('Fixture 6: Empty and whitespace-only notes return isEmpty=true', () => {
  assert.equal(parseSections('', 'Empty').isEmpty, true);
  assert.equal(parseSections('   \n\t\r\n  ', 'Blank').isEmpty, true);
});

// Fixture 7: Windows line endings (\r\n)
runCase('Fixture 7: Windows CRLF line endings normalized cleanly', () => {
  const crlf = '## 🚀 Logic\r\n1. Start\r\n2. End\r\n\r\n## 2. Complexity\r\n- Time: O(1)\r\n- Space: O(1)';
  const parsed = parseSections(crlf, 'Test');
  assert.equal(parsed.sections.length, 2);
  assert.equal(parsed.sections[0].id, 'logic');
  assert.equal(parsed.sections[0].icon, 'Settings');
  assert.equal(parsed.sections[1].id, 'complexity');
  assert.equal(parsed.sections[1].complexityRows?.length, 2);
});

// Fixture 8: Duplicate headings
runCase('Fixture 8: Duplicate headings produce deduplicated ids (approach, approach-2)', () => {
  const md = `### Approach
First idea

### Approach
Alternative idea`;
  const parsed = parseSections(md, 'Dupes');
  assert.deepEqual(
    parsed.sections.map((s) => s.id),
    ['approach', 'approach-2']
  );
});

// Extra: Emoji & numbering slugify / sectionMeta check
runCase('Extra: sectionMeta & slugify strip leading emoji and numbering', () => {
  assert.equal(slugify('### 1. Approach'), 'approach');
  assert.equal(slugify('🚀 Logic'), 'logic');
  assert.equal(sectionMeta('1. 🚀 Important Condition').icon, 'AlertCircle');
});

console.log(`\nParser checks summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
