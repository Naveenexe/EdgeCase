import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import {
  NotebookPen,
  Plus,
  Search,
  Trash2,
  Check,
  Tag,
  FileText,
  ArrowRight,
  ArrowLeft,
  FolderOpen,
  Folder,
  ChevronRight,
  ChevronDown,
  Home,
  Eye,
  Pencil,
  AlertCircle,
  TreePine,
  Network,
  Layers,
  Table,
  Code,
  Database,
  Cpu
} from 'lucide-react';
import { parseSections, stripMarkdown, getTopicIconName } from '../components/notes/parseNote';
import NoteRenderer from '../components/notes/NoteRenderer';
import NoteEditor from '../components/notes/NoteEditor';
import NoteToc from '../components/notes/NoteToc';
import '../components/notes/notes-view.css';

const TOPIC_ICON_COMPONENTS = {
  TreePine,
  Network,
  Layers,
  Table,
  Code,
  Database,
  Cpu,
  Folder
};

export default function Notes() {
  const {
    user,
    topicNotes,
    createTopicNote,
    updateTopicNote,
    deleteTopicNote,
    notesSyncStatus,
    chapters,
    showToast
  } = useApp();

  // Filter & selection state
  const [selectedTopicFilter, setSelectedTopicFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNoteId, setSelectedNoteId] = useState(() => {
    return topicNotes.length > 0 ? topicNotes[0].id : null;
  });
  const [isCreating, setIsCreating] = useState(() => topicNotes.length === 0);
  const autoCreateEmptyRef = useRef(topicNotes.length === 0);
  const [mobileView, setMobileView] = useState(() => (topicNotes.length === 0 ? 'detail' : 'list'));
  const [collapsedGroups, setCollapsedGroups] = useState(() => new Set());
  const pendingSelectNewestRef = useRef(false);

  // Create Note form state (Topic -> Title -> Start Writing)
  const [newTopic, setNewTopic] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [createError, setCreateError] = useState('');

  // Active note editor / preview state
  const activeNote = useMemo(() => {
    return topicNotes.find((n) => n.id === selectedNoteId) || null;
  }, [topicNotes, selectedNoteId]);

  const [editTopic, setEditTopic] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [viewMode, setViewMode] = useState(() => {
    const first = topicNotes[0];
    return first && (first.content || '').trim() ? 'preview' : 'edit';
  });
  const [saveState, setSaveState] = useState('saved'); // 'saved' | 'saving' | 'error'
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const editorTextareaRef = useRef(null);
  const titleInputRef = useRef(null);
  const debounceTimerRef = useRef(null);
  const latestEditRef = useRef({
    isCreating: true,
    activeNote: null,
    editTopic: '',
    editTitle: '',
    editContent: '',
    updateTopicNote: null
  });

  useEffect(() => {
    latestEditRef.current = {
      isCreating,
      activeNote,
      editTopic,
      editTitle,
      editContent,
      updateTopicNote
    };
  }, [isCreating, activeNote, editTopic, editTitle, editContent, updateTopicNote]);

  const flushPendingEdit = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const {
      isCreating: creatingNow,
      activeNote: noteNow,
      editTopic: topicNow,
      editTitle: titleNow,
      editContent: contentNow,
      updateTopicNote: updater
    } = latestEditRef.current;

    if (creatingNow || !noteNow || !updater) return;

    const topicUnchanged = topicNow.trim() === (noteNow.topic || '');
    const titleUnchanged = titleNow.trim() === (noteNow.title || '');
    const contentUnchanged = contentNow === (noteNow.content || '');
    if (topicUnchanged && titleUnchanged && contentUnchanged) return;

    const ok = updater(noteNow.id, {
      topic: topicNow.trim() || noteNow.topic,
      title: titleNow.trim() || noteNow.title,
      content: contentNow
    });
    setSaveState(ok ? 'saved' : 'error');
  }, []);

  // Select newly created note cleanly after state updates
  useEffect(() => {
    if (pendingSelectNewestRef.current && topicNotes.length > 0) {
      pendingSelectNewestRef.current = false;
      const newest = topicNotes[0];
      setSelectedNoteId(newest.id);
      setIsCreating(false);
      setViewMode('edit');
      setEditTopic(newest.topic || '');
      setEditTitle(newest.title || '');
      setEditContent(newest.content || '');
      setTimeout(() => {
        editorTextareaRef.current?.focus();
      }, 40);
    }
  }, [topicNotes]);

  // Sync editor fields & default Preview/Edit mode when selected note changes
  useEffect(() => {
    if (activeNote && !isCreating) {
      setEditTopic(activeNote.topic || '');
      setEditTitle(activeNote.title || '');
      setEditContent(activeNote.content || '');
      setViewMode((activeNote.content || '').trim() ? 'preview' : 'edit');
      setSaveState((prev) => (prev === 'error' ? 'error' : 'saved'));
      setConfirmDeleteId(null);
    }
  }, [activeNote?.id, isCreating]);

  // Apply incoming cloud updates if activeNote changed remotely and user is not mid-debounce
  useEffect(() => {
    if (activeNote && !isCreating && !debounceTimerRef.current) {
      setEditTopic(activeNote.topic || '');
      setEditTitle(activeNote.title || '');
      setEditContent(activeNote.content || '');
    }
  }, [activeNote?.updatedAt]);

  // If cloud sync arrives when page initially opened in empty auto-create state, switch to synced notes
  useEffect(() => {
    if (autoCreateEmptyRef.current && topicNotes.length > 0) {
      autoCreateEmptyRef.current = false;
      setIsCreating(false);
      setSelectedNoteId(topicNotes[0].id);
      setMobileView('list');
    }
  }, [topicNotes]);

  // If all notes are deleted or account changes, keep selection valid
  useEffect(() => {
    if (!isCreating && !activeNote) {
      if (topicNotes.length > 0) {
        setSelectedNoteId(topicNotes[0].id);
      } else {
        autoCreateEmptyRef.current = true;
        setIsCreating(true);
        setMobileView('detail');
      }
    }
  }, [topicNotes, activeNote, isCreating]);

  // Debounced auto-save for active note edits (350 ms)
  useEffect(() => {
    if (isCreating || !activeNote) return;

    const topicUnchanged = editTopic.trim() === (activeNote.topic || '');
    const titleUnchanged = editTitle.trim() === (activeNote.title || '');
    const contentUnchanged = editContent === (activeNote.content || '');

    if (topicUnchanged && titleUnchanged && contentUnchanged) {
      setSaveState((prev) => (prev === 'error' ? 'error' : 'saved'));
      return;
    }

    setSaveState('saving');
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      const ok = updateTopicNote(activeNote.id, {
        topic: editTopic.trim() || activeNote.topic,
        title: editTitle.trim() || activeNote.title,
        content: editContent
      });
      setSaveState(ok ? 'saved' : 'error');
    }, 350);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [editTopic, editTitle, editContent, activeNote, isCreating, updateTopicNote]);

  // Flush pending edits on unmount, pagehide, or tab hidden
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingEdit();
      }
    };
    const handlePageHide = () => {
      flushPendingEdit();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      flushPendingEdit();
    };
  }, [flushPendingEdit]);

  // Distinct topics from user's saved notes with counts
  const topicStats = useMemo(() => {
    const map = new Map();
    topicNotes.forEach((note) => {
      const t = note.topic || 'General';
      map.set(t, (map.get(t) || 0) + 1);
    });
    return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
  }, [topicNotes]);

  // Topic suggestions combining existing topics + chapter topics
  const suggestedTopics = useMemo(() => {
    const defaults = [
      'Arrays & Hashing',
      'Two Pointers',
      'Sliding Window',
      'Binary Search',
      'Linked List',
      'Trees & Graphs',
      'Dynamic Programming',
      'System Design'
    ];
    const fromChapters = (chapters || []).slice(0, 10).map((c) => c.name);
    const existing = topicStats.map((t) => t.name);
    const merged = [...new Set([...existing, ...fromChapters, ...defaults])];
    return merged.slice(0, 10);
  }, [topicStats, chapters]);

  // Filtered notes list
  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return topicNotes.filter((note) => {
      const matchesTopic =
        selectedTopicFilter === 'all' || note.topic === selectedTopicFilter;
      if (!matchesTopic) return false;
      if (!q) return true;
      return (
        note.title.toLowerCase().includes(q) ||
        note.topic.toLowerCase().includes(q) ||
        (note.content || '').toLowerCase().includes(q)
      );
    });
  }, [topicNotes, selectedTopicFilter, searchQuery]);

  // Group filtered notes by topic (preserving insertion order of topics)
  const groupedNotes = useMemo(() => {
    const groups = new Map();
    filteredNotes.forEach((note) => {
      const topicName = note.topic || 'General';
      if (!groups.has(topicName)) groups.set(topicName, []);
      groups.get(topicName).push(note);
    });
    return Array.from(groups.entries()).map(([topic, items]) => ({ topic, items }));
  }, [filteredNotes]);

  // Parsed sections & TOC for active note
  const parsedActiveNote = useMemo(() => {
    if (!activeNote || isCreating) return null;
    return parseSections(editContent, editTitle || activeNote.title);
  }, [activeNote, isCreating, editContent, editTitle]);

  const showToc =
    !isCreating &&
    Boolean(activeNote) &&
    viewMode === 'preview' &&
    Boolean(parsedActiveNote?.toc?.length >= 2);

  const handleOpenNewNote = () => {
    flushPendingEdit();
    autoCreateEmptyRef.current = false;
    setIsCreating(true);
    setCreateError('');
    setNewTopic(selectedTopicFilter !== 'all' ? selectedTopicFilter : '');
    setNewTitle('');
    setConfirmDeleteId(null);
    setMobileView('detail');
  };

  const handleCreateAndWrite = (e) => {
    e.preventDefault();
    const cleanTopic = newTopic.trim();
    const cleanTitle = newTitle.trim();

    if (!cleanTopic) {
      setCreateError('Please enter or select a topic first.');
      return;
    }
    if (!cleanTitle) {
      setCreateError('Please give your note a title before writing.');
      titleInputRef.current?.focus();
      return;
    }

    pendingSelectNewestRef.current = true;
    const ok = createTopicNote({
      topic: cleanTopic,
      title: cleanTitle,
      content: ''
    });

    setCreateError('');
    setSelectedTopicFilter('all');
    setSaveState(ok ? 'saved' : 'error');
    setMobileView('detail');
    if (ok) {
      showToast('Note created — start writing!', 'success');
    } else {
      showToast('Created in memory, but browser storage is full.', 'error');
    }
  };

  const handleSelectNote = (note) => {
    flushPendingEdit();
    setIsCreating(false);
    setSelectedNoteId(note.id);
    setSaveState('saved');
    setConfirmDeleteId(null);
    setMobileView('detail');
  };

  const handleDeleteNote = (id) => {
    deleteTopicNote(id);
    setConfirmDeleteId(null);
    showToast('Note deleted', 'info');
  };

  const toggleGroup = (topicName) => {
    if (!isCreating && activeNote?.topic === topicName) return; // Keep active note's group expanded
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(topicName)) next.delete(topicName);
      else next.add(topicName);
      return next;
    });
  };

  const formatTimestamp = (iso) => {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch (_) {
      return '';
    }
  };

  const displayTopic = editTopic || activeNote?.topic || 'General';
  const TopicIcon = TOPIC_ICON_COMPONENTS[getTopicIconName(displayTopic)] || Folder;

  return (
    <div className="nv-page-root">
      {/* Header Banner */}
      <div className="glass-card nv-header-card">
        <div className="nv-header-left">
          <div className="nv-header-icon">
            <NotebookPen size={22} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="nv-header-title-row">
              <h1 className="nv-header-title">Topic Notes</h1>
              <span className="nv-header-count-pill">
                {topicNotes.length} {topicNotes.length === 1 ? 'note' : 'notes'} · {topicStats.length} {topicStats.length === 1 ? 'topic' : 'topics'}
              </span>
            </div>
            <p className="nv-header-subtitle">
              Create notes for any topic, paste ChatGPT or Claude markdown cleanly, and build your personal study handbook.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleOpenNewNote}
          className="btn-primary nv-new-btn"
        >
          <Plus size={18} />
          <span>New Note</span>
        </button>
      </div>

      {/* Main Workspace Grid */}
      <div
        className={`nv-workspace-grid ${showToc ? 'has-toc' : ''} ${
          mobileView === 'detail' ? 'nv-mobile-detail' : 'nv-mobile-list'
        }`}
      >
        {/* LEFT COLUMN: Search + Topic Filter Chips + Collapsible Topic Groups */}
        <aside className="glass-card nv-sidebar-card" aria-label="Saved notes navigation">
          <div className="nv-search-wrap">
            <Search size={16} className="nv-search-icon" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search notes or topics..."
              aria-label="Search notes or topics"
              className="glass-input nv-search-input"
            />
          </div>

          <div>
            <span className="nv-sidebar-section-label">Topics</span>
            <div className="nv-topic-chips-row">
              <button
                type="button"
                onClick={() => setSelectedTopicFilter('all')}
                className={`nv-topic-chip ${selectedTopicFilter === 'all' ? 'is-active' : ''}`}
              >
                <span>All</span>
                <span className="nv-topic-chip-count">{topicNotes.length}</span>
              </button>
              {topicStats.map((t) => (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => setSelectedTopicFilter(t.name)}
                  className={`nv-topic-chip ${selectedTopicFilter === t.name ? 'is-active' : ''}`}
                >
                  <span>{t.name}</span>
                  <span className="nv-topic-chip-count">{t.count}</span>
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
            <span className="nv-sidebar-section-label">
              Saved Notes ({filteredNotes.length})
            </span>

            {groupedNotes.length > 0 ? (
              <div className="nv-groups-scroll">
                {groupedNotes.map(({ topic, items }) => {
                  const containsActive = !isCreating && items.some((n) => n.id === activeNote?.id);
                  const isExpanded = containsActive || !collapsedGroups.has(topic);

                  return (
                    <div key={topic} className="nv-group-block">
                      <button
                        type="button"
                        onClick={() => toggleGroup(topic)}
                        className="nv-group-toggle"
                        aria-expanded={isExpanded}
                      >
                        <span className="nv-group-toggle-left">
                          {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          <span className="nv-group-name">{topic}</span>
                        </span>
                        <span className="nv-group-count">{items.length}</span>
                      </button>

                      {isExpanded && (
                        <div className="nv-group-items">
                          {items.map((note) => {
                            const isActive = !isCreating && activeNote?.id === note.id;
                            const cleanPreview = stripMarkdown(note.content || '', note.title);
                            return (
                              <button
                                key={note.id}
                                type="button"
                                onClick={() => handleSelectNote(note)}
                                className={`nv-note-item ${isActive ? 'is-active' : ''}`}
                              >
                                <div className="nv-note-item-top">
                                  <span className="nv-note-item-title">{note.title}</span>
                                  <span className="nv-note-item-date">
                                    {formatTimestamp(note.updatedAt)}
                                  </span>
                                </div>
                                <div className="nv-note-item-preview">
                                  {cleanPreview || 'No content written yet...'}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="nv-sidebar-empty">
                <FolderOpen size={24} style={{ opacity: 0.7 }} />
                <p style={{ margin: 0 }}>
                  {topicNotes.length === 0
                    ? 'No notes yet. Create your first topic note!'
                    : 'No notes match your search or topic filter.'}
                </p>
              </div>
            )}
          </div>
        </aside>

        {/* CENTER COLUMN: Create Note Form OR Preview / Edit Workspace */}
        <section className="glass-card nv-main-card">
          {topicNotes.length > 0 && (
            <div className="nv-mobile-back-row">
              <button
                type="button"
                onClick={() => {
                  flushPendingEdit();
                  setMobileView('list');
                }}
                className="btn-secondary nv-mobile-back-btn"
              >
                <ArrowLeft size={15} />
                <span>All notes</span>
              </button>
            </div>
          )}

          {isCreating ? (
            <form onSubmit={handleCreateAndWrite} className="nv-create-form">
              <div className="nv-create-header">
                <span className="nv-create-badge">Create New Note</span>
                <h2 className="nv-create-heading">Pick a topic and give your note a title</h2>
                <p className="nv-create-subtext">
                  Once you set a topic and title, your writing workspace will open immediately.
                </p>
              </div>

              <div>
                <label htmlFor="new-note-topic" className="input-label">
                  1. Topic
                </label>
                <div className="nv-field-icon-wrap">
                  <Tag size={16} className="nv-field-icon" />
                  <input
                    id="new-note-topic"
                    type="text"
                    value={newTopic}
                    onChange={(e) => {
                      setNewTopic(e.target.value);
                      if (createError) setCreateError('');
                    }}
                    placeholder="Type any topic (e.g. Dynamic Programming, Binary Trees, System Design...)"
                    className="glass-input nv-field-input-icon"
                    autoFocus
                  />
                </div>

                <div className="nv-suggestion-pills">
                  {suggestedTopics.map((topic) => (
                    <button
                      key={topic}
                      type="button"
                      onClick={() => {
                        setNewTopic(topic);
                        if (createError) setCreateError('');
                      }}
                      className={`nv-suggestion-pill ${newTopic.trim() === topic ? 'is-active' : ''}`}
                    >
                      {topic}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="new-note-title" className="input-label">
                  2. Note Title
                </label>
                <div className="nv-field-icon-wrap">
                  <FileText size={16} className="nv-field-icon" />
                  <input
                    id="new-note-title"
                    ref={titleInputRef}
                    type="text"
                    value={newTitle}
                    onChange={(e) => {
                      setNewTitle(e.target.value);
                      if (createError) setCreateError('');
                    }}
                    placeholder="Give your note a clear title (e.g. Left View of Binary Tree)"
                    className="glass-input nv-field-input-icon"
                  />
                </div>
              </div>

              {createError && <div className="nv-create-error">{createError}</div>}

              <div className="nv-create-actions">
                <button type="submit" className="btn-primary" style={{ minHeight: '48px', padding: '0 24px' }}>
                  <span>Create &amp; Write Notes</span>
                  <ArrowRight size={16} />
                </button>

                {topicNotes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreating(false);
                      if (!selectedNoteId && topicNotes[0]) {
                        setSelectedNoteId(topicNotes[0].id);
                      }
                    }}
                    className="btn-secondary"
                    style={{ minHeight: '48px' }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          ) : activeNote ? (
            <>
              {/* Breadcrumb */}
              <nav className="nv-breadcrumb" aria-label="Breadcrumb">
                <Link to="/" className="nv-breadcrumb-home" aria-label="Home">
                  <Home size={13} />
                </Link>
                <ChevronRight size={13} aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setSelectedTopicFilter('all')}
                  style={{ color: 'inherit', fontWeight: 'inherit' }}
                >
                  Notes
                </button>
                <ChevronRight size={13} aria-hidden="true" />
                <span style={{ color: 'var(--text-color)' }}>{displayTopic}</span>
              </nav>

              {/* Top Title, Topic Chip, Save State, Mode Switch & Delete */}
              <div className="nv-note-top-bar">
                <div className="nv-note-title-block">
                  {viewMode === 'edit' ? (
                    <input
                      id="active-note-title"
                      type="text"
                      aria-label="Note title"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="Note title..."
                      className="glass-input nv-title-edit-input"
                    />
                  ) : (
                    <h1 className="nv-note-heading-display">
                      {editTitle.trim() || activeNote.title}
                    </h1>
                  )}

                  <div className="nv-note-meta-chips">
                    {viewMode === 'edit' ? (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <TopicIcon size={14} style={{ color: 'var(--accent-soft-text)' }} />
                        <input
                          type="text"
                          aria-label="Note topic"
                          value={editTopic}
                          onChange={(e) => setEditTopic(e.target.value)}
                          className="nv-topic-inline-input"
                          placeholder="Topic"
                        />
                      </div>
                    ) : (
                      <span className="nv-topic-badge">
                        <TopicIcon size={13} aria-hidden="true" />
                        <span>{displayTopic}</span>
                      </span>
                    )}

                    <span
                      className={`nv-save-pill ${
                        saveState === 'error'
                          ? 'is-error'
                          : saveState === 'saving'
                            ? 'is-saving'
                            : 'is-saved'
                      }`}
                    >
                      {saveState === 'saved' ? <Check size={13} /> : null}
                      {saveState === 'error' ? <AlertCircle size={13} /> : null}
                      <span>
                        {saveState === 'error'
                          ? 'Not saved — browser storage is full'
                          : saveState === 'saving'
                            ? 'Saving...'
                            : user?.username
                              ? notesSyncStatus === 'syncing'
                                ? 'Saved · Syncing...'
                                : notesSyncStatus === 'offline'
                                  ? 'Saved locally · Offline'
                                  : notesSyncStatus === 'migration-needed'
                                    ? 'Saved locally · Run v4 SQL'
                                    : 'Saved · Cloud synced'
                              : 'Saved'}
                      </span>
                    </span>

                    <span className="nv-char-count">{editContent.length} chars</span>
                  </div>
                </div>

                <div className="nv-controls-right">
                  {/* Single Preview / Edit Segmented Toggle */}
                  <div className="nv-mode-switch" role="tablist" aria-label="Note view mode">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={viewMode === 'preview'}
                      onClick={() => {
                        flushPendingEdit();
                        setViewMode('preview');
                      }}
                      className={`nv-mode-btn ${viewMode === 'preview' ? 'is-active' : ''}`}
                    >
                      <Eye size={14} />
                      <span>Preview</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={viewMode === 'edit'}
                      onClick={() => {
                        setViewMode('edit');
                        requestAnimationFrame(() => editorTextareaRef.current?.focus());
                      }}
                      className={`nv-mode-btn ${viewMode === 'edit' ? 'is-active' : ''}`}
                    >
                      <Pencil size={14} />
                      <span>Edit</span>
                    </button>
                  </div>

                  {/* Two-step Delete Confirmation */}
                  {confirmDeleteId === activeNote.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleDeleteNote(activeNote.id)}
                        className="nv-confirm-delete-btn"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="btn-secondary"
                        style={{ minHeight: '38px', padding: '6px 12px', fontSize: 'var(--text-sm)' }}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(activeNote.id)}
                      className="btn-secondary nv-delete-btn"
                      aria-label="Delete note"
                    >
                      <Trash2 size={15} />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Body: Preview Cards OR Markdown Editor */}
              {viewMode === 'preview' ? (
                <NoteRenderer
                  value={editContent}
                  title={editTitle || activeNote.title}
                  parsed={parsedActiveNote}
                />
              ) : (
                <NoteEditor
                  id="active-note-body"
                  ariaLabel="Notes content"
                  value={editContent}
                  onChange={setEditContent}
                  onBlur={flushPendingEdit}
                  textareaRef={editorTextareaRef}
                />
              )}
            </>
          ) : null}
        </section>

        {/* RIGHT COLUMN / TOP CHIPS: Table of Contents */}
        {showToc && <NoteToc items={parsedActiveNote.toc} />}
      </div>
    </div>
  );
}
