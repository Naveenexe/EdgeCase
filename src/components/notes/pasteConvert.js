// Clipboard HTML -> Markdown converter for pasting ChatGPT / Claude rich notes (M1)
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

const KNOWN_LANGUAGES = new Set([
  'java',
  'python',
  'py',
  'javascript',
  'js',
  'typescript',
  'ts',
  'jsx',
  'tsx',
  'sql',
  'bash',
  'sh',
  'shell',
  'zsh',
  'json',
  'yaml',
  'yml',
  'c',
  'cpp',
  'c++',
  'go',
  'golang',
  'css',
  'html',
  'xml',
  'markup',
  'markdown',
  'md',
  'text',
  'plaintext'
]);

const SEMANTIC_SELECTOR =
  'h1, h2, h3, h4, h5, h6, ul, ol, li, table, pre, blockquote, strong, b, em, i, code, a';
const RICH_SELECTOR = 'h1, h2, h3, h4, h5, h6, ul, ol, table, pre, blockquote, strong, b, em, i, a';

function looksLikeMarkdown(plain) {
  if (!plain || !plain.trim()) return false;
  const normalized = plain.replace(/\r\n?/g, '\n');
  if (/^\s*#{1,6}\s+\S/m.test(normalized)) return true;
  if (/^\s*(`{3,}|~{3,})/m.test(normalized)) return true;
  const listLines = normalized
    .split('\n')
    .filter((l) => /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(l));
  return listLines.length >= 2;
}

function normalizeLang(raw) {
  if (!raw) return '';
  const cleaned = String(raw)
    .trim()
    .toLowerCase()
    .replace(/^language-/, '')
    .replace(/^lang-/, '');
  if (cleaned === 'py') return 'python';
  if (cleaned === 'js') return 'javascript';
  if (cleaned === 'ts') return 'typescript';
  if (cleaned === 'c++') return 'cpp';
  if (cleaned === 'yml') return 'yaml';
  if (cleaned === 'sh' || cleaned === 'shell' || cleaned === 'zsh') return 'bash';
  if (cleaned === 'golang') return 'go';
  if (cleaned === 'plaintext' || cleaned === 'text') return '';
  return KNOWN_LANGUAGES.has(cleaned) ? cleaned : cleaned.replace(/[^a-z0-9_-]/g, '');
}

function detectLanguageFromElement(el) {
  if (!el) return '';
  const dataLang =
    el.getAttribute?.('data-language') ||
    el.getAttribute?.('data-lang') ||
    '';
  if (dataLang) return normalizeLang(dataLang);

  const cls = el.getAttribute?.('class') || '';
  const match = /(?:language-|lang-)([a-zA-Z0-9_+#-]+)/.exec(cls);
  if (match) return normalizeLang(match[1]);

  return '';
}

function extractCodeFromPre(preEl) {
  // Prefer inner <code> element if present
  const codeEl = preEl.querySelector('code');

  // Inspect language on code, pre, or header labels inside/adjacent to pre
  let lang =
    detectLanguageFromElement(codeEl) ||
    detectLanguageFromElement(preEl) ||
    detectLanguageFromElement(preEl.parentElement);

  // Check for ChatGPT/Claude small header labels inside <pre> (e.g. <div><span>java</span><button>Copy code</button></div>)
  const clone = (codeEl || preEl).cloneNode(true);
  if (!codeEl) {
    const headerCandidates = Array.from(clone.querySelectorAll('div, span, header'));
    for (const cand of headerCandidates) {
      const txt = (cand.textContent || '').trim().toLowerCase();
      if (!txt) continue;
      if (txt === 'copy code' || txt === 'copy' || txt === 'copied') {
        cand.remove();
        continue;
      }
      if (!lang && KNOWN_LANGUAGES.has(txt)) {
        lang = normalizeLang(txt);
        cand.remove();
        continue;
      }
      if (txt.endsWith('copy code') || txt.endsWith('copy')) {
        const maybeLang = txt.replace(/copy code$|copy$/i, '').trim();
        if (!lang && KNOWN_LANGUAGES.has(maybeLang)) {
          lang = normalizeLang(maybeLang);
          cand.remove();
        }
      }
    }
  } else if (preEl.parentElement) {
    // Check sibling elements inside the wrapper for a language label or Copy button
    const siblings = Array.from(preEl.parentElement.children);
    for (const sib of siblings) {
      if (sib === preEl || sib.contains(preEl)) continue;
      const txt = (sib.textContent || '').trim().toLowerCase();
      const cleanedTxt = txt.replace(/\bcopy code\b|\bcopied\b|\bcopy\b/gi, '').trim();
      const firstToken = cleanedTxt.split(/\s+/)[0];
      if (KNOWN_LANGUAGES.has(firstToken) && cleanedTxt.split(/\s+/).length <= 2) {
        if (!lang) lang = normalizeLang(firstToken);
        sib.remove();
        continue;
      }
      if (!cleanedTxt && txt) {
        sib.remove();
      }
    }
  }

  // Also check direct child header div inside preEl when codeEl exists separately
  if (codeEl) {
    const preChildren = Array.from(preEl.children);
    for (const ch of preChildren) {
      if (ch === codeEl || ch.contains(codeEl)) continue;
      const txt = (ch.textContent || '').trim().toLowerCase();
      const firstToken = txt.split(/\s+/)[0];
      if (!lang && KNOWN_LANGUAGES.has(firstToken)) {
        lang = normalizeLang(firstToken);
      }
    }
  }

  let codeText = clone.textContent || '';
  // Strip any leading/trailing stray blank lines
  codeText = codeText.replace(/^\n+|\n+$/g, '');
  return { lang, codeText };
}

function sanitizeDomForMarkdown(doc) {
  const body = doc.body;
  if (!body) return;

  // 1. Remove non-content / unsafe elements
  const unsafe = body.querySelectorAll(
    'script, style, iframe, object, embed, link, meta, svg, form, input, button, noscript'
  );
  unsafe.forEach((el) => el.remove());

  // 2. Remove Copy code / Copy labels left in wrapper headers before <pre>
  body.querySelectorAll('div, span, p').forEach((el) => {
    if (el.children.length > 0) return;
    const txt = (el.textContent || '').trim();
    if (/^(?:copy code|copy|copied!?\s*)$/i.test(txt)) {
      el.remove();
    }
  });

  // 3. Normalize <pre> blocks before unwrapping divs/spans
  body.querySelectorAll('pre').forEach((preEl) => {
    const { lang, codeText } = extractCodeFromPre(preEl);
    preEl.setAttribute('data-chainline-lang', lang || '');
    preEl.setAttribute('data-chainline-code', codeText);
  });

  // 4. Remove on* and style attributes everywhere
  body.querySelectorAll('*').forEach((el) => {
    Array.from(el.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'style') {
        el.removeAttribute(attr.name);
      }
    });
  });

  // 5. Unwrap generic <span> wrappers (preserving children) and flat redundant <div> wrappers
  body.querySelectorAll('span').forEach((span) => {
    if (span.closest('pre')) return;
    const parent = span.parentNode;
    if (!parent) return;
    while (span.firstChild) {
      parent.insertBefore(span.firstChild, span);
    }
    parent.removeChild(span);
  });

  // Unwrap <div> wrappers that only wrap block children or code containers
  const divs = Array.from(body.querySelectorAll('div')).reverse();
  divs.forEach((div) => {
    if (div.closest('pre')) return;
    const parent = div.parentNode;
    if (!parent) return;
    // If div contains only inline text / elements and has sibling blocks, keep paragraph separation
    const hasOnlyInline = !div.querySelector('p, h1, h2, h3, h4, h5, h6, ul, ol, pre, table, blockquote, div');
    if (hasOnlyInline && div.textContent?.trim()) {
      const p = doc.createElement('p');
      while (div.firstChild) p.appendChild(div.firstChild);
      parent.replaceChild(p, div);
      return;
    }
    while (div.firstChild) {
      parent.insertBefore(div.firstChild, div);
    }
    parent.removeChild(div);
  });
}

function createTurndownService() {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*'
  });

  td.use(gfm);

  // Custom fenced <pre> rule for ChatGPT & Claude code blocks
  td.addRule('chainlineCodeBlock', {
    filter: (node) => node.nodeName === 'PRE',
    replacement: (_content, node) => {
      const hasPrecomputed = node.hasAttribute?.('data-chainline-code');
      let lang = '';
      let codeText = '';
      if (hasPrecomputed) {
        lang = node.getAttribute('data-chainline-lang') || '';
        codeText = node.getAttribute('data-chainline-code') || '';
      } else {
        const extracted = extractCodeFromPre(node);
        lang = extracted.lang;
        codeText = extracted.codeText;
      }

      const fence = codeText.includes('```') ? '~~~~' : '```';
      return `\n\n${fence}${lang}\n${codeText}\n${fence}\n\n`;
    }
  });

  // Clean table cells: convert <br> to space and escape pipes inside cells
  td.addRule('chainlineTableCell', {
    filter: ['th', 'td'],
    replacement: (content, node) => {
      const cleaned = content
        .replace(/\r?\n+/g, ' ')
        .replace(/\|/g, '\\|')
        .replace(/\s+/g, ' ')
        .trim();
      const index = Array.prototype.indexOf.call(node.parentNode.childNodes, node);
      let prefix = '';
      if (index === 0) prefix = '| ';
      return `${prefix}${cleaned} | `;
    }
  });

  // Consistent 2-space nested list indentation
  td.addRule('chainlineListItem', {
    filter: 'li',
    replacement: (content, node, options) => {
      let cleanContent = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '\n')
        .replace(/\n/gm, '\n  ');

      // Support GFM task list checkbox
      const firstChild = node.firstChild;
      if (
        firstChild &&
        firstChild.nodeName === 'INPUT' &&
        firstChild.getAttribute('type') === 'checkbox'
      ) {
        const checked = firstChild.hasAttribute('checked');
        cleanContent = `[${checked ? 'x' : ' '}] ${cleanContent.trimStart()}`;
      }

      let prefix = `${options.bulletListMarker} `;
      const parent = node.parentNode;
      if (parent && parent.nodeName === 'OL') {
        const start = parent.getAttribute('start');
        const items = Array.from(parent.children).filter((c) => c.nodeName === 'LI');
        const index = items.indexOf(node);
        prefix = `${start ? Number(start) + index : index + 1}. `;
      }

      return `${prefix}${cleanContent}${node.nextSibling && !/\n$/.test(cleanContent) ? '\n' : ''}`;
    }
  });

  return td;
}

function postProcessMarkdown(md) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const processed = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    const fenceOpen = /^\s*(`{3,}|~{3,})/.exec(line);
    if (!inFence && fenceOpen) {
      inFence = true;
      fenceChar = fenceOpen[1][0];
      fenceLen = fenceOpen[1].length;
      processed.push(line.trimEnd());
      continue;
    }
    if (inFence) {
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      processed.push(line.replace(/\s+$/g, ''));
      continue;
    }

    // Outside fences: normalize bullet symbol and trim trailing spaces
    line = line
      .replace(/^(\s*)•\s+/, '$1- ')
      .replace(/[ \t]+$/g, '');
    processed.push(line);
  }

  // Balance unclosed fence if needed
  if (inFence) {
    processed.push(fenceChar.repeat(fenceLen));
  }

  return processed
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Convert HTML string from clipboard to clean Markdown.
 * Accepts an optional parserFactory for testing in environments without global DOMParser.
 */
export function convertHtmlToMarkdown(html, parserFactory = null) {
  if (!html || !html.trim()) return '';
  const Parser = parserFactory || (typeof DOMParser !== 'undefined' ? DOMParser : null);
  if (!Parser) return '';

  const parser = new Parser();
  const doc = parser.parseFromString(html, 'text/html');
  sanitizeDomForMarkdown(doc);

  const td = createTurndownService();
  const rawMd = td.turndown(doc.body);
  return postProcessMarkdown(rawMd);
}

/**
 * Decide whether an incoming paste event should convert HTML to Markdown.
 * Returns { convert: boolean, markdown?: string, reason?: string }.
 */
export function prepareClipboardPaste(clipboardData) {
  if (!clipboardData) return { convert: false, reason: 'no-clipboard' };

  const html = clipboardData.getData('text/html');
  const plain = clipboardData.getData('text/plain') || '';
  const types = Array.from(clipboardData.types || []);

  // 1. No HTML -> default plain paste (also keeps Ctrl+Shift+V plain)
  if (!html || !html.trim()) {
    return { convert: false, reason: 'no-html' };
  }

  // 2. VS Code editor copy -> keep plain text untouched
  if (types.includes('vscode-editor-data')) {
    return { convert: false, reason: 'vscode' };
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const body = doc.body;
    if (!body || !body.querySelector(SEMANTIC_SELECTOR)) {
      return { convert: false, reason: 'no-semantic-html' };
    }

    // 3. Plain text already looks like markdown & HTML is just a generic wrapper
    if (looksLikeMarkdown(plain) && !body.querySelector(RICH_SELECTOR)) {
      return { convert: false, reason: 'plain-already-markdown' };
    }

    // 4. Convert HTML -> Markdown
    const markdown = convertHtmlToMarkdown(html);
    if (!markdown) {
      return { convert: false, reason: 'empty-conversion' };
    }

    return { convert: true, markdown };
  } catch (_) {
    return { convert: false, reason: 'error-fallback' };
  }
}
