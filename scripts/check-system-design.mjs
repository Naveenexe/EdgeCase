import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import DOMPurify from 'dompurify';

// In Node without a browser window, dompurify exports without addHook/sanitize.
if (typeof DOMPurify.addHook !== 'function') DOMPurify.addHook = () => {};
if (typeof DOMPurify.removeHook !== 'function') DOMPurify.removeHook = () => {};
if (typeof DOMPurify.sanitize !== 'function') DOMPurify.sanitize = (x) => x;

const { default: mermaid } = await import('mermaid');
mermaid.initialize({ startOnLoad: false });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const INDEX_PATH = path.join(ROOT, 'public', 'data', 'system-design', 'index.json');
const MODULES_DIR = path.join(ROOT, 'public', 'data', 'system-design', 'modules');

const FIXED_HEADINGS_START = ['What and why'];
const FIXED_HEADINGS_END = [
  'Spring Boot connection',
  'Real-world example',
  'Trade-offs',
  'Confusion trap',
  'Interview tip',
  'Key takeaways',
  'Quick check',
  'Next'
];

function countWords(markdownText) {
  // Strip fenced mermaid blocks so diagram syntax doesn't inflate word count
  const withoutMermaid = markdownText.replace(/```mermaid[\s\S]*?```/g, ' ');
  const cleaned = withoutMermaid
    .replace(/```[a-zA-Z0-9_-]*\r?\n/g, ' ')
    .replace(/```/g, ' ')
    .replace(/[#>*`|_~-]/g, ' ');
  return cleaned.trim().split(/\s+/).filter(Boolean).length;
}

function parseMarkdownStructure(content) {
  const lines = content.split(/\r?\n/);
  const h1Headings = [];
  const h2Headings = [];
  const h3UnderQuickCheck = [];
  const textBlocks = [];
  const mermaidBlocks = [];

  let inFence = false;
  let fenceLang = '';
  let fenceStartLine = 0;
  let fenceLines = [];
  let inQuickCheck = false;
  let currentQcQuestion = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceOpen = /^\s*```([a-zA-Z0-9_-]*)\s*$/.exec(line);

    if (!inFence && fenceOpen) {
      inFence = true;
      fenceLang = (fenceOpen[1] || '').toLowerCase();
      fenceStartLine = i + 1;
      fenceLines = [];
      continue;
    }

    if (inFence && /^\s*```\s*$/.test(line)) {
      const body = fenceLines.join('\n').trim();
      if (fenceLang === 'mermaid') {
        mermaidBlocks.push(body);
      } else if (fenceLang === 'text' || fenceLang === 'txt') {
        textBlocks.push({ line: fenceStartLine, lang: fenceLang });
      } else if (fenceLang === '' && /[↓▼│┌┐└┘├┤→←]/.test(body)) {
        textBlocks.push({ line: fenceStartLine, lang: 'plain-ascii' });
      }
      inFence = false;
      fenceLang = '';
      fenceLines = [];
      continue;
    }

    if (inFence) {
      fenceLines.push(line);
      continue;
    }

    const h1 = /^#\s+(.+?)\s*$/.exec(line);
    if (h1) h1Headings.push(h1[1]);

    const h2 = /^##\s+(.+?)\s*$/.exec(line);
    if (h2) {
      const title = h2[1];
      h2Headings.push(title);
      inQuickCheck = title.toLowerCase() === 'quick check';
      currentQcQuestion = null;
      continue;
    }

    if (inQuickCheck) {
      const h3 = /^###\s+(.+?)\s*$/.exec(line);
      if (h3) {
        currentQcQuestion = { question: h3[1], answerLines: [] };
        h3UnderQuickCheck.push(currentQcQuestion);
      } else if (currentQcQuestion && line.trim()) {
        currentQcQuestion.answerLines.push(line.trim());
      }
    }
  }

  return {
    h1Headings,
    h2Headings,
    h3UnderQuickCheck,
    textBlocks,
    mermaidBlocks
  };
}

async function main() {
  if (!fs.existsSync(INDEX_PATH)) {
    console.error(`FAIL: Missing index.json at ${INDEX_PATH}`);
    process.exit(1);
  }

  const indexData = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
  const stages = Array.isArray(indexData?.stages) ? indexData.stages : [];
  const allModules = stages.flatMap((s) =>
    (s.modules || []).map((m) => ({ ...m, stage: s.stage, stageTitle: s.title }))
  );

  const failures = [];
  const rewrittenResults = [];
  const pendingSlugs = [];
  let totalMermaidParsed = 0;

  const comingSoonSlugs = [];

  for (const mod of allModules) {
    const filePath = path.join(MODULES_DIR, `${mod.slug}.md`);

    // Coming-soon lessons are listed in the app but have no lesson file yet
    if (mod.status === 'coming-soon') {
      comingSoonSlugs.push(mod.slug);
      if (fs.existsSync(filePath)) {
        failures.push(`[${mod.slug}] Marked coming-soon but its lesson file is still published`);
      }
      continue;
    }

    if (!fs.existsSync(filePath)) {
      failures.push(`[${mod.slug}] Missing module file: ${filePath}`);
      continue;
    }

    const content = fs.readFileSync(filePath, 'utf8');
    const words = countWords(content);
    const parsed = parseMarkdownStructure(content);

    // Parse all Mermaid blocks regardless of rewritten vs pending
    let mermaidOkCount = 0;
    for (let i = 0; i < parsed.mermaidBlocks.length; i++) {
      totalMermaidParsed++;
      try {
        await mermaid.parse(parsed.mermaidBlocks[i]);
        mermaidOkCount++;
      } catch (err) {
        failures.push(
          `[${mod.slug}] Mermaid block #${i + 1} parse error: ${err?.message || String(err)}`
        );
      }
    }

    const h2Lower = parsed.h2Headings.map((h) => h.toLowerCase());
    const looksRewritten =
      h2Lower.includes('key takeaways') ||
      h2Lower.includes('next') ||
      words >= 800;

    if (!looksRewritten) {
      pendingSlugs.push(mod.slug);
      continue;
    }

    // Strict validation for rewritten modules
    const modFailures = [];
    const isCaseStudy = mod.stage === 5;
    const minWords = isCaseStudy ? 2500 : 1500;
    const maxWords = isCaseStudy ? 3500 : 2500;
    const minDiagrams = isCaseStudy ? 5 : 3;

    if (parsed.h1Headings.length > 0) {
      modFailures.push(`Contains H1 page title (# ${parsed.h1Headings[0]}), which must be omitted`);
    }

    // Check fixed start heading
    if (h2Lower[0] !== FIXED_HEADINGS_START[0].toLowerCase()) {
      modFailures.push(`First heading must be "## ${FIXED_HEADINGS_START[0]}", found "${parsed.h2Headings[0] || 'none'}"`);
    }

    // Check fixed end headings in order
    let prevIdx = 0;
    const endPositions = [];
    for (const req of FIXED_HEADINGS_END) {
      const idx = h2Lower.indexOf(req.toLowerCase());
      if (idx === -1) {
        modFailures.push(`Missing required heading "## ${req}"`);
      } else {
        if (idx <= prevIdx) {
          modFailures.push(`Heading "## ${req}" is out of order`);
        }
        prevIdx = idx;
        endPositions.push(idx);
      }
    }

    // Require at least 1 topic heading between What and why (idx 0) and Spring Boot connection
    const sbIdx = h2Lower.indexOf('spring boot connection');
    if (sbIdx !== -1 && sbIdx <= 1) {
      modFailures.push('Must include at least one ## topic section between "## What and why" and "## Spring Boot connection"');
    }

    if (words < minWords) {
      modFailures.push(`Word count too low: ${words} (minimum ${minWords})`);
    } else if (words > maxWords) {
      modFailures.push(`Word count exceeds target maximum: ${words} (maximum ${maxWords})`);
    }

    if (parsed.mermaidBlocks.length < minDiagrams) {
      modFailures.push(`Too few Mermaid diagrams: ${parsed.mermaidBlocks.length} (minimum ${minDiagrams})`);
    }

    if (parsed.textBlocks.length > 0) {
      modFailures.push(
        `Contains forbidden text/ASCII block(s) at line(s): ${parsed.textBlocks.map((t) => `${t.line}(${t.lang})`).join(', ')}`
      );
    }

    if (parsed.h3UnderQuickCheck.length < 5) {
      modFailures.push(`Too few Quick check questions: ${parsed.h3UnderQuickCheck.length} (minimum 5)`);
    } else {
      const emptyAnswers = parsed.h3UnderQuickCheck.filter((q) => q.answerLines.length === 0);
      if (emptyAnswers.length > 0) {
        modFailures.push(`Quick check question(s) missing answer text: ${emptyAnswers.map((q) => q.question).join('; ')}`);
      }
    }

    if (modFailures.length > 0) {
      modFailures.forEach((f) => failures.push(`[${mod.slug}] ${f}`));
    }

    rewrittenResults.push({
      slug: mod.slug,
      words,
      diagrams: parsed.mermaidBlocks.length,
      mermaidOk: mermaidOkCount,
      quickCheck: parsed.h3UnderQuickCheck.length,
      ok: modFailures.length === 0
    });
  }

  console.log(`Checked ${allModules.length} modules across ${stages.length} stages.`);
  console.log(`Rewritten modules checked: ${rewrittenResults.length} | Pending rewrite: ${pendingSlugs.length} | Mermaid blocks parsed: ${totalMermaidParsed}`);

  if (rewrittenResults.length > 0) {
    console.log('\nRewritten modules:');
    for (const r of rewrittenResults) {
      console.log(`  - ${r.slug}: ${r.words} words, ${r.diagrams} diagrams (${r.mermaidOk} parsed), ${r.quickCheck} quick-check Qs -> ${r.ok ? 'PASS' : 'FAIL'}`);
    }
  }

  if (pendingSlugs.length > 0) {
    console.log(`\nPending modules (${pendingSlugs.length}): ${pendingSlugs.join(', ')}`);
  }

  if (comingSoonSlugs.length > 0) {
    console.log(`\nComing soon (${comingSoonSlugs.length}): ${comingSoonSlugs.join(', ')}`);
  }

  if (failures.length > 0) {
    console.error(`\nFOUND ${failures.length} FAILURE(S):`);
    for (const f of failures) {
      console.error(` - ${f}`);
    }
    process.exit(1);
  }

  console.log('\nPASS: All rewritten modules satisfy every requirement and all pending modules parse cleanly.');
}

main().catch((err) => {
  console.error('Check script crashed:', err);
  process.exit(1);
});
