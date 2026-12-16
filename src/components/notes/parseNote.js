// Pure parsing utilities for Chainline Notes (M1)
// No React or DOM dependencies so this module runs identically in browser & Node tests.

export const SECTION_ICON_RULES = [
  { keywords: ['approach', 'idea', 'intuition', 'thought process'], icon: 'Lightbulb' },
  { keywords: ['data structure', 'data structures'], icon: 'Database' },
  { keywords: ['logic', 'algorithm', 'steps', 'solution', 'procedure'], icon: 'Settings' },
  { keywords: ['important', 'condition', 'edge case', 'pitfall', 'note', 'warning', 'gotcha'], icon: 'AlertCircle' },
  { keywords: ['complexity', 'time', 'space', 'performance'], icon: 'BarChart3' },
  { keywords: ['code', 'implementation', 'program'], icon: 'Code2' },
  { keywords: ['example', 'dry run', 'walkthrough', 'test case'], icon: 'FlaskConical' },
  { keywords: ['concept', 'definition', 'overview', 'introduction', 'what is'], icon: 'BookOpen' },
  { keywords: ['summary', 'takeaway', 'conclusion', 'key points'], icon: 'CheckCircle2' },
  { keywords: ['interview', 'question', 'faq'], icon: 'MessageCircleQuestion' }
];

export const TOPIC_ICON_RULES = [
  { keywords: ['tree', 'bst', 'trie', 'binary tree'], icon: 'TreePine' },
  { keywords: ['graph', 'bfs', 'dfs', 'shortest path', 'topological'], icon: 'Network' },
  { keywords: ['dp', 'dynamic programming', 'memoization', 'knapsack'], icon: 'Layers' },
  { keywords: ['array', 'matrix', 'sliding window', 'two pointers', 'hashing'], icon: 'Table' },
  { keywords: ['string', 'regex', 'palindrome'], icon: 'Code' },
  { keywords: ['sql', 'database', 'indexing', 'postgres', 'sharding'], icon: 'Database' },
  { keywords: ['system', 'architecture', 'distributed', 'cache', 'kafka'], icon: 'Cpu' }
];

/**
 * Normalize line endings to \n.
 */
export function normalizeLineEndings(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/\r\n?/g, '\n');
}

/**
 * Strip leading emoji, pictographs, variation selectors, and numbering like "1. " or "2) ".
 */
export function cleanHeadingLabel(rawHeading) {
  if (!rawHeading) return '';
  let s = String(rawHeading).trim();
  // Strip leading/trailing markdown heading hashes if any
  s = s.replace(/^#{1,6}\s+/, '').replace(/\s+#+\s*$/, '').trim();
  // Loop stripping leading emojis, variation selectors, and numeric prefixes
  for (let i = 0; i < 4; i++) {
    const prev = s;
    s = s
      .replace(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D\s]+/gu, '')
      .replace(/^\d+[.):]\s+/u, '')
      .trim();
    if (s === prev) break;
  }
  return s || String(rawHeading).trim();
}

/**
 * Create URL/anchor-safe slug from heading text (emoji & leading numbers stripped).
 */
export function slugify(text) {
  const cleaned = cleanHeadingLabel(text)
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'section';
}

/**
 * Compute display title, clean title, and matched lucide icon name for a section heading.
 */
export function sectionMeta(headingText) {
  const displayTitle = String(headingText || '').trim();
  const cleanTitle = cleanHeadingLabel(displayTitle);
  const lower = cleanTitle.toLowerCase();

  let icon = 'FileText';
  for (const rule of SECTION_ICON_RULES) {
    if (rule.keywords.some((kw) => lower.includes(kw))) {
      icon = rule.icon;
      break;
    }
  }

  return { displayTitle, cleanTitle, icon };
}

/**
 * Map a topic name to a lucide icon name, falling back to Folder.
 */
export function getTopicIconName(topic) {
  const lower = String(topic || '').trim().toLowerCase();
  for (const rule of TOPIC_ICON_RULES) {
    if (rule.keywords.some((kw) => lower.includes(kw))) {
      return rule.icon;
    }
  }
  return 'Folder';
}

function normalizeTitleCompare(str) {
  return cleanHeadingLabel(str || '')
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Strip markdown syntax for a clean one-line sidebar preview.
 */
export function stripMarkdown(content, noteTitle = '') {
  const normalized = normalizeLineEndings(content);
  if (!normalized.trim()) return '';

  const lines = normalized.split('\n');
  let startIdx = 0;

  // Skip duplicated first H1 title if it matches noteTitle or is the sole H1
  const firstNonEmpty = lines.findIndex((l) => l.trim().length > 0);
  if (firstNonEmpty >= 0) {
    const h1Match = /^#\s+(.+)$/.exec(lines[firstNonEmpty].trim());
    if (h1Match) {
      const h1Count = countTopLevelH1(lines);
      const matchesTitle =
        noteTitle &&
        normalizeTitleCompare(h1Match[1]) === normalizeTitleCompare(noteTitle);
      if (matchesTitle || h1Count === 1) {
        startIdx = firstNonEmpty + 1;
      }
    }
  }

  const out = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!inFence && fenceMatch) {
      inFence = true;
      fenceChar = fenceMatch[1][0];
      fenceLen = fenceMatch[1].length;
      continue;
    }
    if (inFence) {
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
        continue;
      }
      if (line.trim()) out.push(line.trim());
      continue;
    }

    let cleaned = line
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .replace(/^\s*>\s?/, '')
      .replace(/^\s*[-*+]\s+(?:\[[ xX]\]\s+)?/, '')
      .replace(/^\s*\d+[.)]\s+/, '')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,;:!?])/g, '$1$2')
      .replace(/\|/g, ' ')
      .replace(/^[-:| ]+$/g, '')
      .trim();

    if (cleaned) out.push(cleaned);
  }

  return out.join(' ').replace(/\s+/g, ' ').trim();
}

function countTopLevelH1(lines) {
  let count = 0;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  for (const line of lines) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (!inFence && f) {
      inFence = true;
      fenceChar = f[1][0];
      fenceLen = f[1].length;
      continue;
    }
    if (inFence) {
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }
    if (/^#\s+\S/.test(line.trim())) count++;
  }
  return count;
}

/**
 * Detect whether a normalized text note contains no markdown syntax at all.
 */
export function isPlainTextOnly(normalizedText) {
  if (!normalizedText || !normalizedText.trim()) return false;
  const lines = normalizedText.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(`{3,}|~{3,})/.test(line)) return false; // fence
    if (/^\s{0,3}#{1,6}\s+\S/.test(line)) return false; // heading
    if (/^\s*[-*+]\s+\S/.test(line)) return false; // unordered / task list
    if (/^\s*\d+[.)]\s+\S/.test(line)) return false; // ordered list
    if (/^\s*>\s+\S/.test(line)) return false; // blockquote
    if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) return false; // hr
    if (/!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)/.test(line)) return false; // links/images
    if (/`[^`\n]+`/.test(line)) return false; // inline code
    if (/(\*\*|__)\S.*?\S\1|~~\S.*?\S~~/.test(line)) return false; // bold/strike
    if (/(?:^|[^\w*])\*(?!\s)[^*\n]+?(?<!\s)\*(?:$|[^\w*])/.test(line)) return false; // italic *
    if (/(?:^|\s)_(?!\s)[^_\n]+?(?<!\s)_(?:\s|[.,;:!?]|$)/.test(line)) return false; // italic _

    // GFM table check (pipe row followed by delimiter row)
    if (
      i + 1 < lines.length &&
      /\|/.test(line) &&
      /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Detect if a section body is purely complexity bullet/text lines like
 * "Time Complexity: O(N) - reason" and "Space Complexity: O(N) - reason".
 * Returns array of { label, value } or null if any non-empty line fails to parse
 * (so non-complexity content is never dropped).
 */
export function parseComplexityRows(bodyText) {
  if (!bodyText || !bodyText.trim()) return null;
  const lines = bodyText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return null;

  const rows = [];
  const lineRe =
    /^(?:[-*+]\s+)?(?:\*\*|__)?((?:Time|Space|Auxiliary\s+Space|Worst[\s-]Case|Average[\s-]Case|Best[\s-]Case)(?:\s+Complexity)?)(?:\*\*|__)?\s*:\s*(.+)$/i;

  for (const line of lines) {
    const m = lineRe.exec(line);
    if (!m) return null;
    const rawLabel = m[1].trim();
    const rawValue = m[2].replace(/^\*\*|\*\*$/g, '').replace(/^__|__$/g, '').trim();
    if (!rawValue) return null;
    rows.push({
      label: rawLabel.replace(/\s+/g, ' '),
      value: rawValue
    });
  }

  return rows.length > 0 ? rows : null;
}

/**
 * Check if a section body qualifies as "short" for 2-column pairing:
 * under ~6 non-empty lines, no table wider than 2 columns, no fenced code > 4 lines.
 */
function checkShortSection(bodyText) {
  if (!bodyText || !bodyText.trim()) return true;
  const lines = bodyText.split('\n');
  const nonEmptyLines = lines.filter((l) => l.trim().length > 0);
  if (nonEmptyLines.length > 6) return false;

  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceBodyCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceOpen = /^\s*(`{3,}|~{3,})/.exec(line);
    if (!inFence && fenceOpen) {
      inFence = true;
      fenceChar = fenceOpen[1][0];
      fenceLen = fenceOpen[1].length;
      fenceBodyCount = 0;
      continue;
    }
    if (inFence) {
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        if (fenceBodyCount > 4) return false;
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      } else {
        fenceBodyCount++;
        if (fenceBodyCount > 4) return false;
      }
      continue;
    }

    // Check table delimiter row column count (> 2 columns is wide)
    if (/^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line)) {
      const cols = line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|').length;
      if (cols > 2) return false;
    }
  }

  return true;
}

/**
 * Parse a stored note string into structured intro + section cards + TOC items.
 */
export function parseSections(rawContent, noteTitle = '') {
  const normalized = normalizeLineEndings(rawContent);
  if (!normalized.trim()) {
    return {
      isEmpty: true,
      isPlainText: false,
      strippedTitle: null,
      sectionLevel: null,
      intro: '',
      sections: [],
      toc: []
    };
  }

  let lines = normalized.split('\n');
  let strippedTitle = null;

  // Rule 3.1.3: strip first non-empty H1 if it matches noteTitle or is the sole H1
  const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstNonEmptyIdx >= 0) {
    const h1Match = /^#\s+(.+?)\s*$/.exec(lines[firstNonEmptyIdx].trim());
    if (h1Match) {
      const h1Count = countTopLevelH1(lines);
      const matchesTitle =
        noteTitle &&
        normalizeTitleCompare(h1Match[1]) === normalizeTitleCompare(noteTitle);
      if (matchesTitle || h1Count === 1) {
        strippedTitle = h1Match[1].trim();
        lines = [
          ...lines.slice(0, firstNonEmptyIdx),
          ...lines.slice(firstNonEmptyIdx + 1)
        ];
        // Trim leading blank lines left behind after stripping H1
        while (lines.length > 0 && lines[0].trim() === '') {
          lines.shift();
        }
      }
    }
  }

  const remainingText = lines.join('\n');
  if (!remainingText.trim()) {
    return {
      isEmpty: true,
      isPlainText: false,
      strippedTitle,
      sectionLevel: null,
      intro: '',
      sections: [],
      toc: []
    };
  }

  // Plain-text check (Rule 3.2)
  if (isPlainTextOnly(remainingText)) {
    return {
      isEmpty: false,
      isPlainText: true,
      strippedTitle,
      sectionLevel: null,
      intro: remainingText,
      sections: [],
      toc: []
    };
  }

  // Scan headings outside code fences to find lowest heading level among H2 and H3
  let hasH2 = false;
  let hasH3 = false;
  {
    let inFence = false;
    let fenceChar = '';
    let fenceLen = 0;

    for (const line of lines) {
      const fenceOpen = /^\s*(`{3,}|~{3,})/.exec(line);
      if (!inFence && fenceOpen) {
        inFence = true;
        fenceChar = fenceOpen[1][0];
        fenceLen = fenceOpen[1].length;
        continue;
      }
      if (inFence) {
        const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
        if (closeRe.test(line)) {
          inFence = false;
          fenceChar = '';
          fenceLen = 0;
        }
        continue;
      }

      if (/^##\s+\S/.test(line)) hasH2 = true;
      else if (/^###\s+\S/.test(line)) hasH3 = true;
    }
  }

  const sectionLevel = hasH2 ? 2 : hasH3 ? 3 : null;
  if (!sectionLevel) {
    return {
      isEmpty: false,
      isPlainText: false,
      strippedTitle,
      sectionLevel: null,
      intro: remainingText.trim(),
      sections: [],
      toc: []
    };
  }

  const headingRe = sectionLevel === 2 ? /^##\s+(.+?)\s*$/ : /^###\s+(.+?)\s*$/;
  const introLines = [];
  const rawSections = [];
  let currentSection = null;

  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (const line of lines) {
    const fenceOpen = /^\s*(`{3,}|~{3,})/.exec(line);
    if (!inFence && fenceOpen) {
      inFence = true;
      fenceChar = fenceOpen[1][0];
      fenceLen = fenceOpen[1].length;
      if (currentSection) currentSection.lines.push(line);
      else introLines.push(line);
      continue;
    }
    if (inFence) {
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      if (currentSection) currentSection.lines.push(line);
      else introLines.push(line);
      continue;
    }

    const match = headingRe.exec(line);
    if (match) {
      if (currentSection) rawSections.push(currentSection);
      currentSection = { heading: match[1].trim(), lines: [] };
    } else {
      if (currentSection) currentSection.lines.push(line);
      else introLines.push(line);
    }
  }
  if (currentSection) rawSections.push(currentSection);

  const usedSlugs = new Map();
  const sections = rawSections.map((sec) => {
    const meta = sectionMeta(sec.heading);
    const baseSlug = slugify(meta.cleanTitle);
    const seenCount = usedSlugs.get(baseSlug) || 0;
    usedSlugs.set(baseSlug, seenCount + 1);
    const id = seenCount === 0 ? baseSlug : `${baseSlug}-${seenCount + 1}`;

    const body = sec.lines.join('\n').trim();
    const complexityRows = parseComplexityRows(body);

    return {
      id,
      title: meta.displayTitle,
      cleanTitle: meta.cleanTitle,
      icon: meta.icon,
      body,
      complexityRows,
      isShort: checkShortSection(body)
    };
  });

  const toc = sections.map((s) => ({
    id: s.id,
    title: s.cleanTitle || s.title,
    displayTitle: s.title,
    icon: s.icon
  }));

  return {
    isEmpty: false,
    isPlainText: false,
    strippedTitle,
    sectionLevel,
    intro: introLines.join('\n').trim(),
    sections,
    toc
  };
}
