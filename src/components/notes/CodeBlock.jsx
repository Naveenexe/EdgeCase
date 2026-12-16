import React, { useState, useMemo } from 'react';
import Prism from 'prismjs';
import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-yaml';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-css';
import { Copy, Check } from 'lucide-react';
import './notes-view.css';

const SUPPORTED_LANG_MAP = {
  java: 'java',
  py: 'python',
  python: 'python',
  js: 'javascript',
  javascript: 'javascript',
  ts: 'typescript',
  typescript: 'typescript',
  jsx: 'jsx',
  sql: 'sql',
  bash: 'bash',
  sh: 'bash',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  c: 'c',
  cpp: 'cpp',
  go: 'go',
  css: 'css',
  html: 'markup'
};

const DISPLAY_LABEL_MAP = {
  java: 'java',
  python: 'python',
  javascript: 'javascript',
  typescript: 'typescript',
  jsx: 'jsx',
  sql: 'sql',
  bash: 'bash',
  json: 'json',
  yaml: 'yaml',
  c: 'c',
  cpp: 'cpp',
  go: 'go',
  css: 'css',
  markup: 'html'
};

function mapTokenTypeClass(type) {
  switch (type) {
    case 'keyword':
    case 'atrule':
    case 'rule':
    case 'important':
    case 'tag':
      return 'nv-tok-keyword';
    case 'string':
    case 'char':
    case 'attr-value':
    case 'template-string':
    case 'regex':
      return 'nv-tok-string';
    case 'number':
    case 'boolean':
    case 'constant':
      return 'nv-tok-number';
    case 'comment':
    case 'prolog':
    case 'doctype':
    case 'cdata':
      return 'nv-tok-comment';
    case 'function':
    case 'class-name':
    case 'builtin':
    case 'property':
    case 'attr-name':
      return 'nv-tok-function';
    case 'operator':
    case 'punctuation':
      return 'nv-tok-punct';
    default:
      return '';
  }
}

function renderPrismTokens(tokens, keyPrefix = 't') {
  if (typeof tokens === 'string') return tokens;
  if (!Array.isArray(tokens)) {
    if (tokens && typeof tokens === 'object' && 'type' in tokens) {
      const cls = mapTokenTypeClass(tokens.type);
      const inner = renderPrismTokens(tokens.content, `${keyPrefix}-n`);
      return cls ? (
        <span key={keyPrefix} className={cls}>
          {inner}
        </span>
      ) : (
        <React.Fragment key={keyPrefix}>{inner}</React.Fragment>
      );
    }
    return String(tokens ?? '');
  }

  return tokens.map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (typeof tok === 'string') return tok;
    const cls = mapTokenTypeClass(tok.type);
    const inner = renderPrismTokens(tok.content, key);
    return cls ? (
      <span key={key} className={cls}>
        {inner}
      </span>
    ) : (
      <React.Fragment key={key}>{inner}</React.Fragment>
    );
  });
}

export default function CodeBlock({ language = '', code = '' }) {
  const [copied, setCopied] = useState(false);

  const normalizedInputLang = String(language || '').trim().toLowerCase();
  const prismLangKey = SUPPORTED_LANG_MAP[normalizedInputLang] || null;
  const displayLang =
    DISPLAY_LABEL_MAP[prismLangKey] || normalizedInputLang || 'code';

  const cleanCode = String(code || '').replace(/\n$/, '');
  const lineCount = useMemo(() => cleanCode.split('\n').length, [cleanCode]);
  const isVeryLong = lineCount > 40;

  const tokenized = useMemo(() => {
    if (!prismLangKey || !Prism.languages[prismLangKey]) {
      return null;
    }
    try {
      return Prism.tokenize(cleanCode, Prism.languages[prismLangKey]);
    } catch (_) {
      return null;
    }
  }, [cleanCode, prismLangKey]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(cleanCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch (_) {
      // Clipboard API may fail in non-secure contexts
    }
  };

  return (
    <div className="nv-codeblock">
      <div className="nv-codeblock-header">
        <span className="nv-codeblock-lang">{displayLang}</span>
        <button
          type="button"
          onClick={handleCopy}
          className={`nv-codeblock-copy ${copied ? 'is-copied' : ''}`}
          aria-label={copied ? 'Copied code' : 'Copy code'}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className={`nv-codeblock-pre ${isVeryLong ? 'is-scrollable' : ''}`}>
        <code className="nv-codeblock-code">
          {tokenized ? renderPrismTokens(tokenized) : cleanCode}
        </code>
      </pre>
    </div>
  );
}
