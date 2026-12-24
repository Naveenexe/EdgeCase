import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { api, getNextReviewDate, getFriendlyErrorMessage } from '../services/api';
import { FEATURES } from '../config/features';
import {
  getSdNotesStorageKey,
  loadSdNotesMap,
  saveSdModuleNote
} from '../components/system-design/sdStorage';

const AppContext = createContext(null);

// Signed-out progress lives only in this browser; signed-in progress lives in Supabase
const GUEST_PROGRESS_KEY = 'chainline_guest_progress';

function loadGuestProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(GUEST_PROGRESS_KEY)) || {};
    return {
      progress: saved.progress && typeof saved.progress === 'object' ? saved.progress : {},
      reviews: Array.isArray(saved.reviews) ? saved.reviews : [],
      activity: Array.isArray(saved.activity) ? saved.activity : []
    };
  } catch (_) {
    return { progress: {}, reviews: [], activity: [] };
  }
}

export function AppProvider({ children }) {
  const [questions, setQuestions] = useState([]);
  const [chapters, setChapters] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loadingData, setLoadingData] = useState(true);

  // User session
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem('chainline_session_user');
      return saved ? JSON.parse(saved) : null;
    } catch (_) {
      return null;
    }
  });

  const [pinHash, setPinHash] = useState(() => {
    return localStorage.getItem('chainline_session_pin_hash') || null;
  });

  // Theme state: 'light', 'evening', 'dark' (URL param > user profile > localStorage > 'light')
  const [theme, setTheme] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlTheme = params.get('theme');
      if (urlTheme && ['light', 'evening', 'dark'].includes(urlTheme)) return urlTheme;
    } catch (_) { }
    if (user?.theme) return user.theme;
    const saved = localStorage.getItem('chainline_theme');
    return saved || 'light';
  });

  // Language state: 'java' or 'python' (URL param > user profile > localStorage > 'java')
  const [language, setLanguage] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlLang = params.get('lang');
      if (urlLang && ['java', 'python'].includes(urlLang)) return urlLang;
    } catch (_) { }
    if (user?.language) return user.language;
    return localStorage.getItem('chainline_language') || 'java';
  });

  // Apply theme to root DOM element
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('chainline_theme', theme);
  }, [theme]);

  // Keep language in localStorage
  useEffect(() => {
    localStorage.setItem('chainline_language', language);
  }, [language]);

  // State maps
  const [initialGuest] = useState(() => (user ? null : loadGuestProgress()));
  const [progressMap, setProgressMap] = useState(initialGuest?.progress || {});
  const [reviews, setReviews] = useState(initialGuest?.reviews || []);
  const [activity, setActivity] = useState(initialGuest?.activity || []);
  // True once a signed-in user's saved progress has actually arrived from the server
  const [progressSynced, setProgressSynced] = useState(false);
  const [toast, setToast] = useState(null);

  // Lets async work notice that the user signed out or switched while it was in flight
  const sessionUserRef = useRef(null);
  sessionUserRef.current = user?.username || null;

  // Keep signed-out progress across refreshes
  useEffect(() => {
    if (user) return;
    try {
      localStorage.setItem(GUEST_PROGRESS_KEY, JSON.stringify({ progress: progressMap, reviews, activity }));
    } catch (_) { }
  }, [user, progressMap, reviews, activity]);

  // Pick up signed-out progress made in another tab, so tabs do not overwrite each other
  useEffect(() => {
    if (user) return;
    const handleStorage = (e) => {
      if (e.key !== GUEST_PROGRESS_KEY) return;
      const guest = loadGuestProgress();
      setProgressMap(guest.progress);
      setReviews(guest.reviews);
      setActivity(guest.activity);
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [user]);

  // SRS 3.0: Stats and Interview Plan
  const [statsMap, setStatsMap] = useState(() => {
    try {
      const saved = localStorage.getItem('chainline_guest_stats');
      return saved ? JSON.parse(saved) : {};
    } catch (_) {
      return {};
    }
  });

  const [interviewPlan, setInterviewPlan] = useState(() => {
    try {
      const saved = localStorage.getItem('chainline_guest_interview');
      return saved ? JSON.parse(saved) : { date: null, company: null };
    } catch (_) {
      return { date: null, company: null };
    }
  });

  // Topic Notes & System Design Notes (User-scoped localStorage cache + Supabase sync)
  const notesUserPrefix = useMemo(() => {
    return user?.username ? user.username.toLowerCase() : 'guest';
  }, [user?.username]);

  const notesStorageKey = useMemo(() => {
    return `chainline_topic_notes_${notesUserPrefix}`;
  }, [notesUserPrefix]);

  const sdNotesStorageKey = useMemo(() => {
    return `chainline_sd_notes_${notesUserPrefix}`;
  }, [notesUserPrefix]);

  const [topicNotes, setTopicNotes] = useState(() => {
    try {
      const initialKey = `chainline_topic_notes_${user?.username ? user.username.toLowerCase() : 'guest'}`;
      const saved = localStorage.getItem(initialKey);
      return saved ? JSON.parse(saved) : [];
    } catch (_) {
      return [];
    }
  });

  const [sdNotesMap, setSdNotesMap] = useState(() => loadSdNotesMap(user));
  const [notesSyncStatus, setNotesSyncStatus] = useState(() => (user ? 'syncing' : 'local')); // 'local' | 'syncing' | 'synced' | 'offline' | 'migration-needed'

  const topicNotesRef = useRef(topicNotes);
  useEffect(() => {
    topicNotesRef.current = topicNotes;
  }, [topicNotes]);

  const sdNotesRef = useRef(sdNotesMap);
  useEffect(() => {
    sdNotesRef.current = sdNotesMap;
  }, [sdNotesMap]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(notesStorageKey);
      const parsed = saved ? JSON.parse(saved) : [];
      const list = Array.isArray(parsed) ? parsed : [];
      topicNotesRef.current = list;
      setTopicNotes(list);
    } catch (_) {
      topicNotesRef.current = [];
      setTopicNotes([]);
    }
    const loadedSd = loadSdNotesMap(user);
    sdNotesRef.current = loadedSd;
    setSdNotesMap(loadedSd);
    if (!user) {
      setNotesSyncStatus('local');
    }
  }, [notesStorageKey, sdNotesStorageKey, user]);

  // Load static questions, chapters and companies
  useEffect(() => {
    async function loadStaticData() {
      try {
        const [chRes, qRes, compRes] = await Promise.all([
          fetch('/data/chapters.json'),
          fetch('/data/questions.json'),
          fetch('/data/companies.json').catch(() => null)
        ]);
        const chData = await chRes.json();
        const qData = await qRes.json();
        let compData = { companies: [] };
        if (compRes && compRes.ok) {
          try {
            compData = await compRes.json();
          } catch (_) { }
        }

        let finalChapters = chData;
        let finalQuestions = qData;
        if (!FEATURES.part2Questions) {
          finalChapters = chData.filter(c => c.order <= 18);
          finalQuestions = qData.filter(q => q.seq <= 300);
        }

        setChapters(finalChapters);
        setQuestions(finalQuestions);
        setCompanies(compData?.companies || []);
      } catch (err) {
        console.error('Failed to load static question/chapter/company data:', err);
      } finally {
        setLoadingData(false);
      }
    }
    loadStaticData();
  }, []);

  const getPendingKey = (username) => `chainline_notes_pending_${username.toLowerCase()}`;
  const getMigratedKey = (username) => `chainline_notes_migrated_${username.toLowerCase()}`;

  const readPendingQueue = (username) => {
    try {
      const raw = localStorage.getItem(getPendingKey(username));
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        upsertIds: Array.isArray(parsed?.upsertIds) ? parsed.upsertIds : [],
        deleteIds: Array.isArray(parsed?.deleteIds) ? parsed.deleteIds : [],
        sdSlugs: Array.isArray(parsed?.sdSlugs) ? parsed.sdSlugs : []
      };
    } catch (_) {
      return { upsertIds: [], deleteIds: [], sdSlugs: [] };
    }
  };

  const writePendingQueue = (username, queue) => {
    try {
      const isEmpty =
        queue.upsertIds.length === 0 &&
        queue.deleteIds.length === 0 &&
        queue.sdSlugs.length === 0;
      if (isEmpty) {
        localStorage.removeItem(getPendingKey(username));
      } else {
        localStorage.setItem(getPendingKey(username), JSON.stringify(queue));
      }
    } catch (_) { }
  };

  const syncNotesWithCloud = useCallback(async (username, hash) => {
    if (!username) return;
    const cleanUser = username.trim().toLowerCase();
    const tKey = `chainline_topic_notes_${cleanUser}`;
    const sKey = getSdNotesStorageKey({ username: cleanUser });
    const migratedKey = getMigratedKey(cleanUser);

    setNotesSyncStatus('syncing');

    try {
      const isMigrated = localStorage.getItem(migratedKey) === '1';
      let localTopics = [];
      try {
        const rawT = localStorage.getItem(tKey);
        const parsedT = rawT ? JSON.parse(rawT) : [];
        if (Array.isArray(parsedT)) localTopics = parsedT;
      } catch (_) { }

      let localSd = {};
      try {
        const rawS = localStorage.getItem(sKey);
        const parsedS = rawS ? JSON.parse(rawS) : {};
        if (parsedS && typeof parsedS === 'object' && !Array.isArray(parsedS)) localSd = parsedS;
      } catch (_) { }

      // Flush any pending offline mutations first
      const pending = readPendingQueue(cleanUser);
      const remaining = { upsertIds: [], deleteIds: [], sdSlugs: [] };

      for (const id of pending.upsertIds) {
        const note = localTopics.find((n) => n.id === id);
        if (!note) continue;
        try {
          await api.saveTopicNote({ username: cleanUser, pinHash: hash, note });
        } catch (err) {
          remaining.upsertIds.push(id);
          throw err;
        }
      }

      for (const id of pending.deleteIds) {
        try {
          await api.deleteTopicNote({ username: cleanUser, pinHash: hash, id });
        } catch (err) {
          remaining.deleteIds.push(id);
          throw err;
        }
      }

      for (const slug of pending.sdSlugs) {
        try {
          await api.saveSdNote({
            username: cleanUser,
            pinHash: hash,
            slug,
            content: localSd[slug] || ''
          });
        } catch (err) {
          remaining.sdSlugs.push(slug);
          throw err;
        }
      }

      writePendingQueue(cleanUser, remaining);

      let notesPayload = null;
      if (!isMigrated && (localTopics.length > 0 || Object.keys(localSd).length > 0)) {
        notesPayload = await api.syncLocalNotes({
          username: cleanUser,
          pinHash: hash,
          topicNotes: localTopics,
          sdNotes: localSd
        });
      } else {
        notesPayload = await api.getNotes(cleanUser, hash);
      }

      localStorage.setItem(migratedKey, '1');

      const serverTopics = Array.isArray(notesPayload?.topic_notes)
        ? notesPayload.topic_notes
        : [];
      const serverSd =
        notesPayload?.sd_notes &&
        typeof notesPayload.sd_notes === 'object' &&
        !Array.isArray(notesPayload.sd_notes)
          ? notesPayload.sd_notes
          : {};

      topicNotesRef.current = serverTopics;
      setTopicNotes(serverTopics);
      try {
        localStorage.setItem(tKey, JSON.stringify(serverTopics));
      } catch (_) { }

      sdNotesRef.current = serverSd;
      setSdNotesMap(serverSd);
      try {
        localStorage.setItem(sKey, JSON.stringify(serverSd));
      } catch (_) { }

      setNotesSyncStatus('synced');
    } catch (err) {
      const msg = String(err?.message || '');
      if (msg.includes('404') || msg.includes('PGRST202') || msg.includes('Could not find the function')) {
        console.warn('Supabase notes RPCs not installed yet. Run supabase/migration-v4-notes.sql in Supabase SQL Editor.');
        setNotesSyncStatus('migration-needed');
      } else {
        console.warn('Failed to sync notes from Supabase:', msg);
        setNotesSyncStatus('offline');
      }
    }
  }, []);

  // Sync state directly from Supabase
  const syncUserState = useCallback(async (username, hash) => {
    if (!username) return;
    try {
      const [state, extras] = await Promise.all([
        api.getState(username, hash),
        api.getExtras(username, hash).catch(err => {
          console.warn('Failed to load extras:', err.message);
          return null;
        }),
        syncNotesWithCloud(username, hash)
      ]);
      if (sessionUserRef.current !== username) return;

      const pMap = {};
      if (Array.isArray(state?.progress)) {
        state.progress.forEach(p => { pMap[p.question_seq] = p; });
      }
      setProgressMap(pMap);
      setReviews(state?.reviews || []);
      setActivity(state?.activity || []);
      setProgressSynced(true);

      if (extras) {
        if (extras.interview_date !== undefined || extras.interview_company !== undefined) {
          setInterviewPlan({
            date: extras.interview_date || null,
            company: extras.interview_company || null
          });
        }
        if (Array.isArray(extras.stats)) {
          const sMap = {};
          extras.stats.forEach(s => {
            sMap[s.question_seq] = {
              seconds: s.seconds || 0,
              attempts: s.attempts || 0,
              forgotCount: s.forgot_count || 0,
              slow: Boolean(s.slow),
              lastAt: s.last_at || null
            };
          });
          setStatsMap(sMap);
        }
      }
    } catch (err) {
      console.warn('Failed to sync user state from Supabase:', err.message);
    }
  }, []);

  useEffect(() => {
    if (user && user.username) {
      syncUserState(user.username, pinHash);
    }
  }, [user?.username, pinHash, syncUserState]);

  // Handle Login (Section 5.2 & FR-1)
  const login = async (username, pin) => {
    try {
      const res = await api.login(username, pin);
      setUser(res.user);
      setPinHash(res.pinHash);
      localStorage.setItem('chainline_session_user', JSON.stringify(res.user));
      if (res.pinHash) {
        localStorage.setItem('chainline_session_pin_hash', res.pinHash);
      } else {
        localStorage.removeItem('chainline_session_pin_hash');
      }

      if (res.user.theme) {
        setTheme(res.user.theme);
      }
      if (res.user.language) {
        setLanguage(res.user.language);
        localStorage.setItem('chainline_language', res.user.language);
      }

      const pMap = {};
      if (res.state && Array.isArray(res.state.progress)) {
        res.state.progress.forEach(p => { pMap[p.question_seq] = p; });
      }
      setProgressMap(pMap);
      setReviews(res.state?.reviews || []);
      setActivity(res.state?.activity || []);
      syncUserState(res.user.username, res.pinHash);
      return res.user;
    } catch (err) {
      throw err;
    }
  };

  // Handle Register (Section 5.2 & FR-1a)
  const register = async ({ username, displayName, pin, dailyGoal, language, theme: chosenTheme }) => {
    try {
      const selectedTheme = chosenTheme || theme || 'light';
      const res = await api.register(username, displayName, pin, dailyGoal, language, selectedTheme);
      setUser(res.user);
      setPinHash(res.pinHash);
      localStorage.setItem('chainline_session_user', JSON.stringify(res.user));
      if (res.pinHash) {
        localStorage.setItem('chainline_session_pin_hash', res.pinHash);
      } else {
        localStorage.removeItem('chainline_session_pin_hash');
      }

      setTheme(selectedTheme);
      setLanguage(language || 'java');
      localStorage.setItem('chainline_language', language || 'java');
      setProgressMap({});
      setReviews([]);
      setActivity([]);
      setStatsMap({});
      setInterviewPlan({ date: null, company: null });
      return res.user;
    } catch (err) {
      throw err;
    }
  };

  // Handle Logout
  const logout = () => {
    setUser(null);
    setPinHash(null);
    setProgressSynced(false);
    // Back to whatever was saved in this browser while signed out
    const guest = loadGuestProgress();
    setProgressMap(guest.progress);
    setReviews(guest.reviews);
    setActivity(guest.activity);
    setStatsMap({});
    setInterviewPlan({ date: null, company: null });
    localStorage.removeItem('chainline_session_user');
    localStorage.removeItem('chainline_session_pin_hash');
  };

  // Delete User Account (Section 7.2 & Acceptance #14)
  const deleteAccount = async () => {
    if (!user) return;
    const cleanUser = user.username.toLowerCase();
    try {
      await api.deleteUser({ username: user.username, pinHash });
      try {
        localStorage.removeItem(`chainline_topic_notes_${cleanUser}`);
        localStorage.removeItem(getSdNotesStorageKey({ username: cleanUser }));
        localStorage.removeItem(getMigratedKey(cleanUser));
        localStorage.removeItem(getPendingKey(cleanUser));
      } catch (_) { }
      logout();
      showToast('Account and all progress successfully deleted.', 'info');
    } catch (err) {
      showToast('Failed to delete account: ' + err.message, 'error');
    }
  };

  // Update Progress (FR-35, Section 7.2)
  const updateProgress = async ({ questionSeq, status, mistake, notes, remind = true, dueDate = null }) => {
    const prevProgress = { ...progressMap };
    const prevReviews = [...reviews];
    const prevActivity = [...activity];

    const todayStr = new Date().toISOString().split('T')[0];
    const existing = progressMap[questionSeq];
    const wasAlreadyDone = existing && existing.status === 'done';

    const updatedItem = {
      question_seq: questionSeq,
      status: status,
      mistake: mistake !== undefined ? mistake : (existing?.mistake || false),
      notes: notes !== undefined ? notes : (existing?.notes || ''),
      solved_at: status === 'done' ? (existing?.solved_at || new Date().toISOString()) : existing?.solved_at,
      updated_at: new Date().toISOString()
    };

    setProgressMap(prev => ({
      ...prev,
      [questionSeq]: updatedItem
    }));

    if (!user) return;

    if (status === 'done' && !wasAlreadyDone) {
      setActivity(prev => {
        const copy = [...prev];
        const idx = copy.findIndex(a => a.day === todayStr);
        if (idx >= 0) {
          copy[idx] = { ...copy[idx], solved_count: copy[idx].solved_count + 1 };
        } else {
          copy.push({ day: todayStr, solved_count: 1 });
        }
        return copy;
      });

      if (remind) {
        const tomStr = getNextReviewDate(0);
        setReviews(prev => {
          const filtered = prev.filter(r => r.question_seq !== questionSeq);
          filtered.push({ question_seq: questionSeq, due_date: tomStr, step: 0, source: 'auto' });
          return filtered;
        });
        api.saveReview({
          username: user.username,
          pinHash,
          seq: questionSeq,
          due: tomStr,
          step: 0,
          source: 'auto'
        });
      }
    } else if (status === 'revisit') {
      const revDate = dueDate || getNextReviewDate(0);
      setReviews(prev => {
        const filtered = prev.filter(r => r.question_seq !== questionSeq);
        filtered.push({ question_seq: questionSeq, due_date: revDate, step: 0, source: 'manual' });
        return filtered;
      });
      api.saveReview({
        username: user.username,
        pinHash,
        seq: questionSeq,
        due: revDate,
        step: 0,
        source: 'manual'
      });
    }

    try {
      await api.saveProgress({
        username: user.username,
        pinHash,
        seq: questionSeq,
        status,
        mistake: updatedItem.mistake,
        notes: updatedItem.notes,
        day: todayStr
      });
    } catch (err) {
      console.error('Failed to save progress, rolling back:', err);
      if (sessionUserRef.current !== user.username) return;
      setProgressMap(prevProgress);
      setReviews(prevReviews);
      setActivity(prevActivity);
      showToast('Failed to save progress. Changes rolled back.', 'error');
    }
  };

  // Submit Review Action (Section 5.6: Recalled or Forgot)
  const submitReview = async ({ questionSeq, action, dueDate = null }) => {
    if (action === 'delete') {
      setReviews(prev => prev.filter(r => r.question_seq !== questionSeq));
      if (user && user.username) {
        try {
          await api.deleteReview({ username: user.username, pinHash, seq: questionSeq });
        } catch (err) {
          console.error('Failed to delete review:', err);
        }
      }
      return;
    }

    if (action === 'recalled') {
      const rev = reviews.find(r => r.question_seq === questionSeq);
      if (!rev) return;

      if (rev.step >= 3) {
        // Step 4 finished (completed 21-day review)
        setReviews(prev => prev.filter(r => r.question_seq !== questionSeq));
        if (user && user.username) {
          try {
            await api.deleteReview({ username: user.username, pinHash, seq: questionSeq });
          } catch (err) {
            console.error(err);
          }
        }
        showToast(`Problem #${questionSeq} master review completed!`, 'info');
        return;
      }

      const nextStep = rev.step + 1;
      const nextDue = getNextReviewDate(nextStep);
      setReviews(prev => prev.map(r => r.question_seq === questionSeq ? {
        ...r,
        step: nextStep,
        due_date: nextDue
      } : r));

      if (user && user.username) {
        try {
          await api.saveReview({
            username: user.username,
            pinHash,
            seq: questionSeq,
            due: nextDue,
            step: nextStep,
            source: rev.source || 'auto'
          });
        } catch (err) {
          console.error(err);
        }
      }
      showToast(`Next review scheduled for ${nextDue}`, 'info');
    } else if (action === 'forgot') {
      const tomStr = getNextReviewDate(0);
      setReviews(prev => {
        const filtered = prev.filter(r => r.question_seq !== questionSeq);
        filtered.push({ question_seq: questionSeq, due_date: tomStr, step: 0, source: 'auto' });
        return filtered;
      });

      // Keep counting Forgot in question_stats (save_stats with p_forgot true) for the Needs attention card per Part 6
      saveQuestionStats(questionSeq, { forgot: true });

      if (user && user.username) {
        try {
          await api.saveReview({
            username: user.username,
            pinHash,
            seq: questionSeq,
            due: tomStr,
            step: 0,
            source: 'auto'
          });
        } catch (err) {
          console.error('Failed to save review on forgot:', err);
        }
      }

      showToast('Reset to Step 1. Due tomorrow.', 'info');
    }
  };

  // Update preferred code language ('java' | 'python') across the entire app
  const updateLanguage = useCallback(async (newLang) => {
    if (newLang !== 'java' && newLang !== 'python') return;
    setLanguage(newLang);
    localStorage.setItem('chainline_language', newLang);

    if (user) {
      const updatedUser = { ...user, language: newLang };
      setUser(updatedUser);
      localStorage.setItem('chainline_session_user', JSON.stringify(updatedUser));
      try {
        await api.saveSettings({
          username: user.username,
          pinHash,
          displayName: user.display_name,
          dailyGoal: user.daily_goal,
          language: newLang,
          theme: user.theme || theme
        });
      } catch (err) {
        console.error('Failed to sync language to server:', err);
      }
    }
  }, [user, pinHash, theme]);

  // Update Settings (FR-26, Section 5.7)
  const updateSettings = async ({ displayName, dailyGoal, language: newLang, theme: newTheme }) => {
    if (newTheme) {
      setTheme(newTheme);
      localStorage.setItem('chainline_theme', newTheme);
    }
    if (newLang) {
      setLanguage(newLang);
      localStorage.setItem('chainline_language', newLang);
    }

    if (!user) {
      return;
    }

    const updatedUser = {
      ...user,
      display_name: displayName !== undefined ? displayName : user.display_name,
      daily_goal: dailyGoal !== undefined ? dailyGoal : user.daily_goal,
      language: newLang !== undefined ? newLang : (user.language || language),
      theme: newTheme !== undefined ? newTheme : (user.theme || theme)
    };

    setUser(updatedUser);
    localStorage.setItem('chainline_session_user', JSON.stringify(updatedUser));

    try {
      await api.saveSettings({
        username: user.username,
        pinHash,
        displayName: updatedUser.display_name,
        dailyGoal: updatedUser.daily_goal,
        language: updatedUser.language,
        theme: updatedUser.theme
      });
      showToast('Settings saved successfully!');
    } catch (err) {
      showToast('Failed to save settings to server: ' + err.message, 'error');
    }
  };

  // Single Toast Notification with 4-second timeout (Part 6)
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message, type = 'info') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast({ message, type });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4000);
  }, []);

  // Calculate Streak
  const streak = useMemo(() => {
    if (!activity || activity.length === 0) return 0;
    const actMap = {};
    activity.forEach(a => {
      if (a.solved_count >= 1) actMap[a.day] = true;
    });

    const todayStr = new Date().toISOString().split('T')[0];
    let checkDate = new Date();
    if (!actMap[todayStr]) {
      checkDate.setDate(checkDate.getDate() - 1);
      const yestStr = checkDate.toISOString().split('T')[0];
      if (!actMap[yestStr]) return 0;
    }

    let count = 0;
    while (true) {
      const dStr = checkDate.toISOString().split('T')[0];
      if (actMap[dStr]) {
        count++;
        checkDate.setDate(checkDate.getDate() - 1);
      } else {
        break;
      }
    }
    return count;
  }, [activity]);

  // Today solved count
  const todaySolvedCount = useMemo(() => {
    const todayStr = new Date().toISOString().split('T')[0];
    const rec = activity.find(a => a.day === todayStr);
    return rec ? rec.solved_count : 0;
  }, [activity]);

  // Due and upcoming reviews
  const todayStr = new Date().toISOString().split('T')[0];

  const dueReviews = useMemo(() => {
    return reviews.filter(r => r.due_date <= todayStr);
  }, [reviews, todayStr]);

  const upcomingReviews = useMemo(() => {
    const nextWeek = new Date();
    nextWeek.setDate(nextWeek.getDate() + 7);
    const nextWeekStr = nextWeek.toISOString().split('T')[0];
    return reviews.filter(r => r.due_date > todayStr && r.due_date <= nextWeekStr);
  }, [reviews, todayStr]);

  // Next Up algorithm
  const getNextUp = useCallback(() => {
    if (!questions || questions.length === 0) return null;
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const p = progressMap[q.seq];
      if (!p || p.status === 'todo' || p.status === 'in_progress') {
        return q;
      }
    }
    return null;
  }, [questions, progressMap]);

  // SRS 3.0: Save question stats
  const saveQuestionStats = useCallback(async (seq, { addSeconds = 0, newAttempt = false, forgot = false, slow = false } = {}) => {
    const qSeq = Number(seq);
    setStatsMap(prev => {
      const existing = prev[qSeq] || { seconds: 0, attempts: 0, forgotCount: 0, slow: false };
      const updated = {
        seconds: (existing.seconds || 0) + (Number(addSeconds) || 0),
        attempts: (existing.attempts || 0) + (newAttempt ? 1 : 0),
        forgotCount: (existing.forgotCount || 0) + (forgot ? 1 : 0),
        slow: existing.slow || Boolean(slow),
        lastAt: new Date().toISOString()
      };
      const nextMap = { ...prev, [qSeq]: updated };
      if (!user) {
        try {
          localStorage.setItem('chainline_guest_stats', JSON.stringify(nextMap));
        } catch (_) { }
      }
      return nextMap;
    });

    if (user && user.username) {
      try {
        await api.saveStats({
          username: user.username,
          pinHash,
          seq: qSeq,
          addSeconds,
          newAttempt,
          forgot,
          slow
        });
      } catch (err) {
        console.warn('Failed to sync stats to server:', err.message);
      }
    }
  }, [user, pinHash]);

  // SRS 3.0: Interview date & company plan
  const updateInterviewPlan = useCallback(async (date, company) => {
    const plan = { date: date || null, company: company ? company.trim() : null };
    setInterviewPlan(plan);
    if (!user) {
      try {
        localStorage.setItem('chainline_guest_interview', JSON.stringify(plan));
      } catch (_) { }
    } else {
      try {
        await api.saveInterview({
          username: user.username,
          pinHash,
          date: plan.date,
          company: plan.company
        });
      } catch (err) {
        console.warn('Failed to save interview plan to server:', err.message);
      }
    }
  }, [user, pinHash]);

  const clearInterviewPlan = useCallback(async () => {
    await updateInterviewPlan(null, null);
  }, [updateInterviewPlan]);

  // Auto-retry cloud sync when browser regains connectivity
  useEffect(() => {
    if (!user?.username) return;
    const handleOnline = () => {
      syncNotesWithCloud(user.username, pinHash);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [user?.username, pinHash, syncNotesWithCloud]);

  const markNotesPending = useCallback((username, updater) => {
    if (!username) return;
    const clean = username.toLowerCase();
    const cur = readPendingQueue(clean);
    updater(cur);
    writePendingQueue(clean, cur);
  }, []);

  const syncTopicNoteToCloud = useCallback(async (note) => {
    if (!user?.username || !note) return;
    const cleanUser = user.username.toLowerCase();
    markNotesPending(cleanUser, (q) => {
      if (!q.upsertIds.includes(note.id)) q.upsertIds.push(note.id);
      q.deleteIds = q.deleteIds.filter((id) => id !== note.id);
    });
    setNotesSyncStatus('syncing');
    try {
      await api.saveTopicNote({ username: cleanUser, pinHash, note });
      markNotesPending(cleanUser, (q) => {
        q.upsertIds = q.upsertIds.filter((id) => id !== note.id);
      });
      setNotesSyncStatus('synced');
    } catch (err) {
      const msg = String(err?.message || '');
      if (msg.includes('404') || msg.includes('PGRST202') || msg.includes('Could not find the function')) {
        setNotesSyncStatus('migration-needed');
      } else {
        setNotesSyncStatus('offline');
      }
    }
  }, [user?.username, pinHash, markNotesPending]);

  // Topic Notes CRUD
  const createTopicNote = useCallback(({ topic, title, content = '' }) => {
    const cleanTopic = (topic || '').trim();
    const cleanTitle = (title || '').trim();
    if (!cleanTopic || !cleanTitle) return false;

    const now = new Date().toISOString();
    const newNote = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      topic: cleanTopic,
      title: cleanTitle,
      content: content || '',
      createdAt: now,
      updatedAt: now
    };

    const next = [newNote, ...(topicNotesRef.current || [])];
    topicNotesRef.current = next;
    setTopicNotes(next);

    let localOk = true;
    try {
      localStorage.setItem(notesStorageKey, JSON.stringify(next));
    } catch (_) {
      localOk = false;
    }

    if (user?.username) {
      syncTopicNoteToCloud(newNote);
    }

    return localOk;
  }, [notesStorageKey, user?.username, syncTopicNoteToCloud]);

  const updateTopicNote = useCallback((id, updates) => {
    if (!id) return false;
    let updatedNote = null;
    const next = (topicNotesRef.current || []).map(note => {
      if (note.id !== id) return note;
      updatedNote = {
        ...note,
        topic: updates.topic !== undefined ? updates.topic.trim() || note.topic : note.topic,
        title: updates.title !== undefined ? updates.title.trim() || note.title : note.title,
        content: updates.content !== undefined ? updates.content : note.content,
        updatedAt: new Date().toISOString()
      };
      return updatedNote;
    });
    topicNotesRef.current = next;
    setTopicNotes(next);

    let localOk = true;
    try {
      localStorage.setItem(notesStorageKey, JSON.stringify(next));
    } catch (_) {
      localOk = false;
    }

    if (user?.username && updatedNote) {
      syncTopicNoteToCloud(updatedNote);
    }

    return localOk;
  }, [notesStorageKey, user?.username, syncTopicNoteToCloud]);

  const deleteTopicNote = useCallback((id) => {
    if (!id) return;
    const next = (topicNotesRef.current || []).filter(note => note.id !== id);
    topicNotesRef.current = next;
    setTopicNotes(next);
    try {
      localStorage.setItem(notesStorageKey, JSON.stringify(next));
    } catch (_) { }

    if (user?.username) {
      const cleanUser = user.username.toLowerCase();
      markNotesPending(cleanUser, (q) => {
        q.upsertIds = q.upsertIds.filter((x) => x !== id);
        if (!q.deleteIds.includes(id)) q.deleteIds.push(id);
      });
      setNotesSyncStatus('syncing');
      api.deleteTopicNote({ username: cleanUser, pinHash, id })
        .then(() => {
          markNotesPending(cleanUser, (q) => {
            q.deleteIds = q.deleteIds.filter((x) => x !== id);
          });
          setNotesSyncStatus('synced');
        })
        .catch((err) => {
          const msg = String(err?.message || '');
          if (msg.includes('404') || msg.includes('PGRST202') || msg.includes('Could not find the function')) {
            setNotesSyncStatus('migration-needed');
          } else {
            setNotesSyncStatus('offline');
          }
        });
    }
  }, [notesStorageKey, user?.username, pinHash, markNotesPending]);

  // System Design Personal Notes CRUD (localStorage cache + Supabase sync)
  const updateSdNote = useCallback((slug, content) => {
    if (!slug) return;
    const nextMap = { ...(sdNotesRef.current || {}) };
    if (content && content.length > 0) {
      nextMap[slug] = content;
    } else {
      delete nextMap[slug];
    }
    sdNotesRef.current = nextMap;
    setSdNotesMap(nextMap);
    saveSdModuleNote(user, slug, content);

    if (user?.username) {
      const cleanUser = user.username.toLowerCase();
      markNotesPending(cleanUser, (q) => {
        if (!q.sdSlugs.includes(slug)) q.sdSlugs.push(slug);
      });
      setNotesSyncStatus('syncing');
      api.saveSdNote({ username: cleanUser, pinHash, slug, content: content || '' })
        .then(() => {
          markNotesPending(cleanUser, (q) => {
            q.sdSlugs = q.sdSlugs.filter((s) => s !== slug);
          });
          setNotesSyncStatus('synced');
        })
        .catch((err) => {
          const msg = String(err?.message || '');
          if (msg.includes('404') || msg.includes('PGRST202') || msg.includes('Could not find the function')) {
            setNotesSyncStatus('migration-needed');
          } else {
            setNotesSyncStatus('offline');
          }
        });
    }
  }, [user, pinHash, markNotesPending]);

  // Export & Import progress
  const exportData = () => {
    const data = {
      version: 4,
      user: {
        username: user?.username,
        display_name: user?.display_name,
        daily_goal: user?.daily_goal,
        language: user?.language,
        theme: user?.theme
      },
      progress: Object.values(progressMap),
      reviews,
      activity,
      stats: Object.entries(statsMap).map(([seq, s]) => ({ question_seq: Number(seq), ...s })),
      interview: interviewPlan,
      topicNotes,
      sdNotes: sdNotesMap,
      exported_at: new Date().toISOString()
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `edgecase-${user?.username || 'progress'}-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Progress exported to JSON file', 'info');
  };

  const importData = (jsonStr) => {
    try {
      const parsed = JSON.parse(jsonStr);
      if (parsed.progress && Array.isArray(parsed.progress)) {
        const pMap = {};
        parsed.progress.forEach(p => { pMap[p.question_seq] = p; });
        setProgressMap(pMap);
      }
      if (parsed.reviews && Array.isArray(parsed.reviews)) {
        setReviews(parsed.reviews);
      }
      if (parsed.activity && Array.isArray(parsed.activity)) {
        setActivity(parsed.activity);
      }
      if (parsed.stats && Array.isArray(parsed.stats)) {
        const sMap = {};
        parsed.stats.forEach(s => {
          sMap[s.question_seq] = {
            seconds: s.seconds || 0,
            attempts: s.attempts || 0,
            forgotCount: s.forgotCount || s.forgot_count || 0,
            slow: Boolean(s.slow),
            lastAt: s.lastAt || s.last_at || null
          };
        });
        setStatsMap(sMap);
      }
      if (parsed.interview && typeof parsed.interview === 'object') {
        setInterviewPlan({
          date: parsed.interview.date || null,
          company: parsed.interview.company || null
        });
      }
      const importedTopics = Array.isArray(parsed.topicNotes) ? parsed.topicNotes : null;
      if (importedTopics) {
        topicNotesRef.current = importedTopics;
        setTopicNotes(importedTopics);
        try {
          localStorage.setItem(notesStorageKey, JSON.stringify(importedTopics));
        } catch (_) { }
      }
      const importedSd =
        parsed.sdNotes && typeof parsed.sdNotes === 'object' && !Array.isArray(parsed.sdNotes)
          ? parsed.sdNotes
          : null;
      if (importedSd) {
        sdNotesRef.current = importedSd;
        setSdNotesMap(importedSd);
        try {
          localStorage.setItem(sdNotesStorageKey, JSON.stringify(importedSd));
        } catch (_) { }
      }
      if (user?.username && (importedTopics || importedSd)) {
        api.syncLocalNotes({
          username: user.username,
          pinHash,
          topicNotes: importedTopics || [],
          sdNotes: importedSd || {}
        })
          .then((res) => {
            if (Array.isArray(res?.topic_notes)) {
              topicNotesRef.current = res.topic_notes;
              setTopicNotes(res.topic_notes);
              try { localStorage.setItem(notesStorageKey, JSON.stringify(res.topic_notes)); } catch (_) { }
            }
            if (res?.sd_notes && typeof res.sd_notes === 'object') {
              sdNotesRef.current = res.sd_notes;
              setSdNotesMap(res.sd_notes);
              try { localStorage.setItem(sdNotesStorageKey, JSON.stringify(res.sd_notes)); } catch (_) { }
            }
            setNotesSyncStatus('synced');
          })
          .catch(() => { });
      }
      showToast('Progress imported successfully', 'info');
    } catch (e) {
      showToast('Failed to import JSON: invalid format', 'error');
    }
  };

  const value = {
    questions,
    chapters,
    companies,
    loadingData,
    user,
    pinHash,
    theme,
    setTheme,
    language,
    setLanguage: updateLanguage,
    updateLanguage,
    progressMap,
    progressSynced,
    reviews,
    activity,
    streak,
    todaySolvedCount,
    dueReviews,
    upcomingReviews,
    statsMap,
    interviewPlan,
    saveQuestionStats,
    updateInterviewPlan,
    clearInterviewPlan,
    topicNotes,
    createTopicNote,
    updateTopicNote,
    deleteTopicNote,
    sdNotesMap,
    updateSdNote,
    notesSyncStatus,
    syncNotesNow: () => syncNotesWithCloud(user?.username, pinHash),
    toast,
    showToast,
    login,
    register,
    logout,
    deleteAccount,
    updateProgress,
    submitReview,
    updateSettings,
    getNextUp,
    exportData,
    importData
  };

  if (typeof window !== 'undefined') {
    window.__chainline = value;
  }

  return (
    <AppContext.Provider value={value}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
