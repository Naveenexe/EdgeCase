import React, { useRef, useState, useEffect } from 'react';
import {
  Heading1,
  Heading2,
  Bold,
  Italic,
  List,
  ListOrdered,
  Link as LinkIcon,
  Code,
  SquareCode,
  Undo2,
  Redo2
} from 'lucide-react';
import { prepareClipboardPaste } from './pasteConvert';
import './notes-view.css';

function insertIntoTextarea(textarea, start, end, replacement, onChange) {
  textarea.focus();
  textarea.setSelectionRange(start, end);
  let ok = false;
  try {
    ok = document.execCommand('insertText', false, replacement);
  } catch (_) {
    ok = false;
  }
  if (!ok) {
    textarea.setRangeText(replacement, start, end, 'select');
    onChange?.(textarea.value);
  }
}

export default function NoteEditor({
  id = 'nv-editor-textarea',
  ariaLabel = 'Note content',
  value = '',
  onChange,
  onBlur,
  placeholder = 'Write your notes, patterns, edge cases, complexity, or paste directly from ChatGPT / Claude...',
  compact = false,
  textareaRef: externalRef = null,
  autoFocus = false
}) {
  const internalRef = useRef(null);
  const textareaRef = externalRef || internalRef;
  const [pasteHint, setPasteHint] = useState('');
  const hintTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    };
  }, []);

  const showPasteHint = () => {
    setPasteHint('Pasted as formatted notes · Ctrl+Z to undo as plain');
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    hintTimerRef.current = setTimeout(() => {
      setPasteHint('');
    }, 4000);
  };

  const wrapSelection = (before, after, fallbackText) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? value.length;
    const end = ta.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const body = selected || fallbackText;
    const replacement = `${before}${body}${after}`;
    insertIntoTextarea(ta, start, end, replacement, onChange);

    requestAnimationFrame(() => {
      const innerStart = start + before.length;
      const innerEnd = innerStart + body.length;
      ta.focus();
      ta.setSelectionRange(innerStart, innerEnd);
    });
  };

  const prefixLines = (mode) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const selStart = ta.selectionStart ?? 0;
    const selEnd = ta.selectionEnd ?? 0;
    const lineStart = value.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1;
    let lineEnd = value.indexOf('\n', selEnd);
    if (lineEnd === -1) lineEnd = value.length;

    const block = value.slice(lineStart, lineEnd);
    const lines = block.split('\n');
    const transformed = lines
      .map((line, idx) => {
        if (mode === 'h1') return `# ${line.replace(/^#{1,6}\s+/, '')}`;
        if (mode === 'h2') return `## ${line.replace(/^#{1,6}\s+/, '')}`;
        if (mode === 'ul') return `- ${line.replace(/^[-*+]\s+/, '')}`;
        if (mode === 'ol') return `${idx + 1}. ${line.replace(/^\d+[.)]\s+/, '')}`;
        return line;
      })
      .join('\n');

    insertIntoTextarea(ta, lineStart, lineEnd, transformed, onChange);
  };

  const insertLink = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? value.length;
    const end = ta.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || 'link text';
    const replacement = `[${selected}](https://)`;
    insertIntoTextarea(ta, start, end, replacement, onChange);
    requestAnimationFrame(() => {
      const urlStart = start + selected.length + 3;
      const urlEnd = urlStart + 'https://'.length;
      ta.focus();
      ta.setSelectionRange(urlStart, urlEnd);
    });
  };

  const insertCodeBlock = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? value.length;
    const end = ta.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || 'code';
    const needsLeadingNl = start > 0 && value[start - 1] !== '\n' ? '\n' : '';
    const prefix = `${needsLeadingNl}\`\`\`java\n`;
    const suffix = `\n\`\`\``;
    insertIntoTextarea(ta, start, end, `${prefix}${selected}${suffix}`, onChange);
    requestAnimationFrame(() => {
      const bodyStart = start + prefix.length;
      const bodyEnd = bodyStart + selected.length;
      ta.focus();
      ta.setSelectionRange(bodyStart, bodyEnd);
    });
  };

  const handleUndo = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.focus();
    try {
      document.execCommand('undo');
    } catch (_) {}
  };

  const handleRedo = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.focus();
    try {
      document.execCommand('redo');
    } catch (_) {}
  };

  const handleKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'b') {
        e.preventDefault();
        wrapSelection('**', '**', 'bold');
      } else if (key === 'i') {
        e.preventDefault();
        wrapSelection('*', '*', 'italic');
      }
    }
  };

  const handlePaste = (e) => {
    const res = prepareClipboardPaste(e.clipboardData);
    if (!res.convert || !res.markdown) return;
    e.preventDefault();
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? value.length;
    const end = ta.selectionEnd ?? value.length;
    insertIntoTextarea(ta, start, end, res.markdown, onChange);
    showPasteHint();
  };

  return (
    <div className={`nv-editor-wrap ${compact ? 'is-compact' : ''}`}>
      <div className="nv-toolbar-row" role="toolbar" aria-label="Markdown formatting toolbar">
        <div className="nv-toolbar-group">
          <button
            type="button"
            className="nv-tool-btn"
            aria-label="Heading 1"
            title="Heading 1"
            onClick={() => prefixLines('h1')}
          >
            <Heading1 size={15} />
          </button>
          <button
            type="button"
            className="nv-tool-btn"
            aria-label="Heading 2"
            title="Heading 2"
            onClick={() => prefixLines('h2')}
          >
            <Heading2 size={15} />
          </button>
        </div>

        <span className="nv-toolbar-sep" aria-hidden="true" />

        <div className="nv-toolbar-group">
          <button
            type="button"
            className="nv-tool-btn"
            aria-label="Bold (Ctrl+B)"
            title="Bold (Ctrl+B)"
            onClick={() => wrapSelection('**', '**', 'bold')}
          >
            <Bold size={15} />
          </button>
          <button
            type="button"
            className="nv-tool-btn"
            aria-label="Italic (Ctrl+I)"
            title="Italic (Ctrl+I)"
            onClick={() => wrapSelection('*', '*', 'italic')}
          >
            <Italic size={15} />
          </button>
        </div>

        <span className="nv-toolbar-sep" aria-hidden="true" />

        <div className="nv-toolbar-group">
          <button
            type="button"
            className="nv-tool-btn"
            aria-label="Bulleted list"
            title="Bulleted list"
            onClick={() => prefixLines('ul')}
          >
            <List size={15} />
          </button>
          <button
            type="button"
            className="nv-tool-btn"
            aria-label="Numbered list"
            title="Numbered list"
            onClick={() => prefixLines('ol')}
          >
            <ListOrdered size={15} />
          </button>
          <button
            type="button"
            className="nv-tool-btn"
            aria-label="Insert link"
            title="Insert link"
            onClick={insertLink}
          >
            <LinkIcon size={15} />
          </button>
          <button
            type="button"
            className="nv-tool-btn"
            aria-label="Inline code"
            title="Inline code"
            onClick={() => wrapSelection('`', '`', 'code')}
          >
            <Code size={15} />
          </button>
          <button
            type="button"
            className="nv-tool-btn"
            aria-label="Code block"
            title="Code block"
            onClick={insertCodeBlock}
          >
            <SquareCode size={15} />
          </button>
        </div>

        <span className="nv-toolbar-sep" aria-hidden="true" />

        <div className="nv-toolbar-group">
          <button
            type="button"
            className="nv-tool-btn"
            aria-label="Undo"
            title="Undo"
            onClick={handleUndo}
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            className="nv-tool-btn"
            aria-label="Redo"
            title="Redo"
            onClick={handleRedo}
          >
            <Redo2 size={15} />
          </button>
        </div>
      </div>

      {pasteHint && (
        <div className="nv-paste-hint" role="status">
          {pasteHint}
        </div>
      )}

      <textarea
        id={id}
        ref={textareaRef}
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        onBlur={onBlur}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className={`glass-input nv-textarea ${compact ? 'is-compact' : ''}`}
      />
    </div>
  );
}
