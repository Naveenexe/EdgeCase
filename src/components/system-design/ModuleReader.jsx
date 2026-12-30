import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  NotebookPen,
  Check,
  Eye,
  Pencil
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import MermaidDiagram from './MermaidDiagram';
import { loadSdNotesMap } from './sdStorage';
import NoteRenderer from '../notes/NoteRenderer';
import NoteEditor from '../notes/NoteEditor';
import CodeBlock from '../notes/CodeBlock';
import LessonSection from './LessonSection';
import { splitSections } from './lessonSections';

const moduleContentCache = new Map();

function splitQuickCheck(markdownText) {
  if (!markdownText) {
    return { bodyMarkdown: '', quickCheckItems: [], closingMarkdown: '' };
  }

  const lines = markdownText.split(/\r?\n/);
  const qcHeadingIndex = lines.findIndex((line) => /^##\s+Quick check\s*$/i.test(line));

  if (qcHeadingIndex === -1) {
    return { bodyMarkdown: markdownText, quickCheckItems: [], closingMarkdown: '' };
  }

  const bodyMarkdown = lines.slice(0, qcHeadingIndex).join('\n').trimEnd();
  const afterQc = lines.slice(qcHeadingIndex + 1);
  const nextHeadingIndex = afterQc.findIndex((line) => /^##\s+/.test(line));
  const qcLines = nextHeadingIndex === -1 ? afterQc : afterQc.slice(0, nextHeadingIndex);
  const closingMarkdown =
    nextHeadingIndex === -1 ? '' : afterQc.slice(nextHeadingIndex).join('\n').trim();

  const items = [];
  let currentQuestion = null;
  let answerLines = [];

  for (const line of qcLines) {
    const qMatch = /^###\s+(.+?)\s*$/.exec(line);
    if (qMatch) {
      if (currentQuestion) {
        items.push({
          question: currentQuestion,
          answer: answerLines.join('\n').trim()
        });
      }
      currentQuestion = qMatch[1];
      answerLines = [];
    } else if (currentQuestion) {
      answerLines.push(line);
    }
  }

  if (currentQuestion) {
    items.push({
      question: currentQuestion,
      answer: answerLines.join('\n').trim()
    });
  }

  return { bodyMarkdown, quickCheckItems: items, closingMarkdown };
}

export default function ModuleReader({
  module,
  isRead = false,
  onToggleRead,
  prevModule = null,
  nextModule = null
}) {
  const { user, sdNotesMap, updateSdNote, notesSyncStatus } = useApp();
  const slug = module?.slug;
  const userKey = user?.username ? user.username.toLowerCase() : 'guest';

  const [markdown, setMarkdown] = useState(() => (slug ? moduleContentCache.get(slug) || '' : ''));
  const [loading, setLoading] = useState(() => Boolean(slug && !moduleContentCache.has(slug)));
  const [error, setError] = useState('');

  // Quick check reveal state (reset when module changes)
  const [revealedSet, setRevealedSet] = useState(() => new Set());

  // Personal note state for active module + user
  const [noteText, setNoteText] = useState(() => {
    if (!slug) return '';
    return sdNotesMap?.[slug] ?? loadSdNotesMap(user)[slug] ?? '';
  });
  const [noteViewMode, setNoteViewMode] = useState(() => {
    const initial = slug ? (sdNotesMap?.[slug] ?? loadSdNotesMap(user)[slug] ?? '') : '';
    return initial.trim() ? 'preview' : 'edit';
  });
  const [noteSaveState, setNoteSaveState] = useState('saved'); // 'saved' | 'saving'
  const noteDirtyRef = useRef(false);
  const noteTextareaRef = useRef(null);
  const latestNoteContextRef = useRef({ user, slug, noteText });

  useEffect(() => {
    latestNoteContextRef.current = { user, slug, noteText };
  }, [user, slug, noteText]);

  // Fetch markdown file
  useEffect(() => {
    if (!slug) return;
    setRevealedSet(new Set());

    if (moduleContentCache.has(slug)) {
      setMarkdown(moduleContentCache.get(slug));
      setLoading(false);
      setError('');
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');

    fetch(`/data/system-design/modules/${slug}.md`)
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Module file unavailable (${res.status})`);
        }
        return res.text();
      })
      .then((text) => {
        moduleContentCache.set(slug, text);
        if (!cancelled) {
          setMarkdown(text);
          setLoading(false);
        }
      })
      .catch((err) => {
        console.error(`Failed to load module "${slug}":`, err);
        if (!cancelled) {
          setError('Unable to load this module right now.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [slug]);

  // Load saved note whenever slug or user changes
  useEffect(() => {
    if (!slug) return;
    noteDirtyRef.current = false;
    const savedMap = loadSdNotesMap(user);
    const initial = sdNotesMap?.[slug] ?? savedMap[slug] ?? '';
    setNoteText(initial);
    setNoteViewMode(initial.trim() ? 'preview' : 'edit');
    setNoteSaveState('saved');
  }, [slug, userKey]);

  // Apply cloud SD note updates when not actively editing locally
  useEffect(() => {
    if (!slug || noteDirtyRef.current) return;
    const synced = sdNotesMap?.[slug] ?? '';
    if (synced !== noteText) {
      setNoteText(synced);
      setNoteViewMode(synced.trim() ? 'preview' : 'edit');
    }
  }, [slug, sdNotesMap]);

  // Debounced auto-save scoped to the specific (user, slug) pair
  useEffect(() => {
    if (!slug || !noteDirtyRef.current) return;

    const targetSlug = slug;
    const textToSave = noteText;
    setNoteSaveState('saving');

    const timer = setTimeout(() => {
      updateSdNote(targetSlug, textToSave);
      noteDirtyRef.current = false;
      setNoteSaveState('saved');
    }, 350);

    return () => {
      clearTimeout(timer);
      if (noteDirtyRef.current) {
        updateSdNote(targetSlug, textToSave);
        noteDirtyRef.current = false;
      }
    };
  }, [noteText, slug, userKey, updateSdNote]);

  const handleNoteChange = (nextValue) => {
    noteDirtyRef.current = true;
    setNoteText(typeof nextValue === 'string' ? nextValue : nextValue?.target?.value ?? '');
  };

  const handleNoteBlur = () => {
    if (slug && noteDirtyRef.current) {
      updateSdNote(slug, noteText);
      noteDirtyRef.current = false;
      setNoteSaveState('saved');
    }
  };

  const { sections, closingSections, quickCheckItems } = useMemo(() => {
    const { bodyMarkdown, quickCheckItems: items, closingMarkdown } = splitQuickCheck(markdown);
    return {
      sections: splitSections(bodyMarkdown),
      closingSections: splitSections(closingMarkdown),
      quickCheckItems: items
    };
  }, [markdown]);

  const toggleQuestion = (idx) => {
    setRevealedSet((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const allRevealed =
    quickCheckItems.length > 0 && revealedSet.size === quickCheckItems.length;

  const toggleAllQuestions = () => {
    if (allRevealed) {
      setRevealedSet(new Set());
    } else {
      setRevealedSet(new Set(quickCheckItems.map((_, idx) => idx)));
    }
  };

  const markdownComponents = useMemo(
    () => ({
      pre({ node, children }) {
        const firstChild = node?.children?.[0];
        const classList = firstChild?.properties?.className || [];
        const isMermaid =
          firstChild?.tagName === 'code' &&
          Array.isArray(classList) &&
          classList.some((cls) => String(cls).includes('language-mermaid'));

        if (isMermaid) {
          return <>{children}</>;
        }
        const langClass = classList.find((cls) => String(cls).startsWith('language-'));
        return (
          <CodeBlock
            language={langClass ? String(langClass).replace('language-', '') : ''}
            code={firstChild?.children?.map((child) => child.value || '').join('') || ''}
          />
        );
      },
      code({ className, children, ...props }) {
        if (/language-mermaid/.test(className || '')) {
          const codeText = String(children).replace(/\n$/, '');
          return <MermaidDiagram code={codeText} />;
        }
        const isInline = !className;
        return (
          <code className={isInline ? 'sd-inline-code' : className} {...props}>
            {children}
          </code>
        );
      },
      p({ node, children }) {
        const first = node?.children?.[0];
        const label = first?.tagName === 'strong' ? first.children?.[0]?.value : '';
        const tone =
          label === 'Wrong idea:' ? 'sd-idea is-wrong' : label === 'Correct idea:' ? 'sd-idea is-right' : undefined;
        return <p className={tone}>{children}</p>;
      },
      table({ children }) {
        return (
          <div className="sd-table-wrap">
            <table>{children}</table>
          </div>
        );
      }
    }),
    []
  );

  if (!module) return null;

  return (
    <article className="sd-article">
      <header className="sd-article-header">
        <div className="sd-article-header-top">
          <span className="sd-stage-badge">{module.stageTitle}</span>

          {onToggleRead && (
            <button
              type="button"
              onClick={onToggleRead}
              className={`sd-read-toggle-btn ${isRead ? 'is-read' : ''}`}
              aria-pressed={isRead}
            >
              {isRead ? <CheckCircle2 size={16} /> : <Circle size={16} />}
              <span>{isRead ? 'Marked as read' : 'Mark as read'}</span>
            </button>
          )}
        </div>
        <h2 className="sd-module-heading">{module.title}</h2>
      </header>

      {loading ? (
        <div className="sd-reader-loading">
          <div className="skeleton" style={{ height: '28px', width: '42%' }} />
          <div className="skeleton" style={{ height: '84px', width: '100%' }} />
          <div className="skeleton" style={{ height: '180px', width: '100%' }} />
        </div>
      ) : error ? (
        <div className="sd-diagram-error">
          <AlertCircle size={18} />
          <span>{error}</span>
        </div>
      ) : (
        <>
          <div className="sd-lesson-stack">
            {sections.map((section, idx) => (
              <LessonSection
                key={`${slug}-${idx}`}
                section={section}
                components={markdownComponents}
              />
            ))}
          </div>

          {/* Quick Check Section with tap-to-reveal answers */}
          {quickCheckItems.length > 0 && (
            <section className="sd-quick-check-section" aria-label="Quick check">
              <div className="sd-section-header-row">
                <div className="sd-section-title-group">
                  <HelpCircle size={18} className="sd-section-icon" />
                  <div>
                    <h3 className="sd-section-heading">Quick Check</h3>
                    <p className="sd-section-subheading">Tap any question to reveal the answer</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={toggleAllQuestions}
                  className="btn-secondary sd-qc-toggle-all"
                >
                  {allRevealed ? 'Hide all' : 'Reveal all'}
                </button>
              </div>

              <div className="sd-qc-list">
                {quickCheckItems.map((item, idx) => {
                  const isOpen = revealedSet.has(idx);
                  return (
                    <div key={idx} className={`sd-qc-card ${isOpen ? 'is-open' : ''}`}>
                      <button
                        type="button"
                        onClick={() => toggleQuestion(idx)}
                        className="sd-qc-trigger"
                        aria-expanded={isOpen}
                      >
                        <span className="sd-qc-question">{item.question}</span>
                        <ChevronDown
                          size={18}
                          className={`sd-qc-chevron ${isOpen ? 'is-rotated' : ''}`}
                        />
                      </button>

                      {isOpen && (
                        <div className="sd-qc-answer">
                          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                            {item.answer}
                          </ReactMarkdown>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {closingSections.map((section, idx) => (
            <LessonSection
              key={`${slug}-closing-${idx}`}
              section={section}
              components={markdownComponents}
            />
          ))}

          {/* Personal Note Box (Auto-saves per user & slug in localStorage) */}
          <section className="sd-notes-section" aria-label="Module personal notes">
            <div className="sd-section-header-row">
              <div className="sd-section-title-group">
                <NotebookPen size={18} className="sd-section-icon" />
                <div>
                  <h3 className="sd-section-heading">Personal Notes</h3>
                  <p className="sd-section-subheading">
                    {user?.username
                      ? notesSyncStatus === 'migration-needed'
                        ? `Saved locally for @${user.username} (run v4 SQL for cloud sync)`
                        : notesSyncStatus === 'offline'
                          ? `Saved locally for @${user.username} (offline — will sync)`
                          : `Synced to Supabase & cached locally for @${user.username}`
                      : 'Saved locally on this device for guest'}
                  </p>
                </div>
              </div>

              <div className="sd-notes-meta" style={{ flexWrap: 'wrap' }}>
                <span className={`sd-save-badge ${noteSaveState === 'saved' ? 'is-saved' : 'is-saving'}`}>
                  {noteSaveState === 'saved' ? <Check size={13} /> : null}
                  <span>{noteSaveState === 'saved' ? 'Saved' : 'Saving...'}</span>
                </span>
                <span className="sd-notes-char-count">{noteText.length} chars</span>

                <div className="nv-mode-switch" role="tablist" aria-label="Personal notes view mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={noteViewMode === 'preview'}
                    onClick={() => {
                      handleNoteBlur();
                      setNoteViewMode('preview');
                    }}
                    className={`nv-mode-btn ${noteViewMode === 'preview' ? 'is-active' : ''}`}
                  >
                    <Eye size={13} />
                    <span>Preview</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={noteViewMode === 'edit'}
                    onClick={() => {
                      setNoteViewMode('edit');
                      requestAnimationFrame(() => noteTextareaRef.current?.focus());
                    }}
                    className={`nv-mode-btn ${noteViewMode === 'edit' ? 'is-active' : ''}`}
                  >
                    <Pencil size={13} />
                    <span>Edit</span>
                  </button>
                </div>
              </div>
            </div>

            {noteViewMode === 'preview' ? (
              <NoteRenderer
                value={noteText}
                title={module.title}
                compact={true}
              />
            ) : (
              <NoteEditor
                id={`sd-note-${slug}`}
                ariaLabel={`Personal notes for ${module.title}`}
                value={noteText}
                onChange={handleNoteChange}
                onBlur={handleNoteBlur}
                placeholder="Write your own summary, Spring Boot takeaways, or interview reminders for this module..."
                compact={true}
                textareaRef={noteTextareaRef}
              />
            )}
          </section>

          {/* Bottom Mark as Read + Previous / Next Footer */}
          <footer className="sd-reader-footer">
            {onToggleRead && (
              <div className="sd-footer-read-row">
                <button
                  type="button"
                  onClick={onToggleRead}
                  className={`sd-read-toggle-btn ${isRead ? 'is-read' : ''}`}
                  aria-pressed={isRead}
                >
                  {isRead ? <CheckCircle2 size={16} /> : <Circle size={16} />}
                  <span>{isRead ? 'Marked as read' : 'Mark as read'}</span>
                </button>
              </div>
            )}

            <div className="sd-prev-next-row">
              {prevModule ? (
                <Link
                  to={`/system-design/${prevModule.slug}`}
                  className="btn-secondary sd-nav-btn sd-nav-prev"
                >
                  <ChevronLeft size={18} className="sd-nav-arrow" />
                  <div className="sd-nav-text">
                    <span className="sd-nav-label">Previous</span>
                    <span className="sd-nav-title">{prevModule.title}</span>
                  </div>
                </Link>
              ) : (
                <button
                  type="button"
                  disabled
                  className="btn-secondary sd-nav-btn sd-nav-prev is-disabled"
                >
                  <ChevronLeft size={18} className="sd-nav-arrow" />
                  <div className="sd-nav-text">
                    <span className="sd-nav-label">Previous</span>
                    <span className="sd-nav-title">Start of curriculum</span>
                  </div>
                </button>
              )}

              {nextModule ? (
                <Link
                  to={`/system-design/${nextModule.slug}`}
                  className="btn-primary sd-nav-btn sd-nav-next"
                >
                  <div className="sd-nav-text sd-nav-text-right">
                    <span className="sd-nav-label">Next</span>
                    <span className="sd-nav-title">{nextModule.title}</span>
                  </div>
                  <ChevronRight size={18} className="sd-nav-arrow" />
                </Link>
              ) : (
                <button
                  type="button"
                  disabled
                  className="btn-secondary sd-nav-btn sd-nav-next is-disabled"
                >
                  <div className="sd-nav-text sd-nav-text-right">
                    <span className="sd-nav-label">Next</span>
                    <span className="sd-nav-title">End of curriculum</span>
                  </div>
                  <ChevronRight size={18} className="sd-nav-arrow" />
                </button>
              )}
            </div>
          </footer>
        </>
      )}
    </article>
  );
}
