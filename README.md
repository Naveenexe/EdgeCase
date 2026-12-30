# EdgeCase · DSA Roadmap Tracker

**Solve in order.** EdgeCase is a curated, sequential Data Structures & Algorithms (DSA) practice tracker built around **500 LeetCode problems** organized across **32 chapters** and **30 company prep tracks**, with spaced-repetition reviews, progressive hints, solve timing, topic notes, and System Design lessons.

See [CHANGELOG.md](CHANGELOG.md) for what changed and when.

---

## Key Features

- **Sequential Problem Chain (`/` & `/roadmap`)**
  - 500 curated problems across 32 chapters split into **Part 1 (Chapters 1–18)** and **Part 2 (Chapters 19–32)**.
  - **Next Up** recommendation engine automatically highlights the next unsolved problem in the chain along with the prerequisite problem it builds on.
  - Filter the roadmap by difficulty (`Easy`, `Medium`, `Hard`), progress status (`Todo`, `In Progress`, `Done`, `Revisit`), mistakes, or company tags.

- **Guided Problem Workspace (`/question/:seq`)**
  - **3-Step Progressive Hints** unlocked one at a time (persisted per question).
  - **Brute Force & Optimal Explanations** with syntax-highlighted **Java** and **Python** solutions (`PrismJS`).
  - **Solve Timer** tracking elapsed time, attempts, and slow solves.
  - **Per-Question Notes** with auto-save and direct links to open the problem on LeetCode.

- **Spaced Repetition & Daily Queue (`/today`)**
  - Automatically schedules solved or revisit-flagged problems using spaced-repetition intervals (**1, 3, 7, and 21 days**).
  - 7-day upcoming review calendar and daily **Recalled / Forgot** review workflow.

- **Topic Notes Handbook (`/notes`)**
  - Accessible directly from the **Home** header and the **Navigation Bar**.
  - Create notes organized by any custom or suggested topic, give each note a title, and write/edit with automatic saving (synced to your account when signed in), topic filtering, and full-text search.

- **System Design Lessons (`/system-design`)**
  - 51 topics in 6 stages, written in simple English for Java and Spring Boot learners. **42 lessons are ready** and 9 are marked **Coming soon**.
  - Diagrams, tap-to-reveal quick checks, read progress, and personal notes for each lesson.

- **Company Prep & Interview Planner (`/companies`, `/companies/:slug`, `/settings`)**
  - Dedicated problem sets for **30 tech companies**.
  - Set an optional target interview date and company to generate dynamic daily problem targets and readiness tracking.

- **Analytics & Weak-Spot Detection (`/stats`)**
  - 12-week activity heatmap, daily streak counter, weekly solve chart, average solve time by difficulty, and a **Needs Attention** detector highlighting chapters with mistakes, forgotten recalls, or slow solves.

- **Three Glassmorphic Themes**
  - Switch seamlessly between **Light**, **Evening (Dusk)**, and **Dark (Midnight)** modes across desktop, tablet, and mobile layouts.

- **Flexible Account & Guest Support**
  - Create a lightweight username account (with an optional 4-digit PIN hashed client-side with SHA-256) backed by Supabase RPCs, or browse immediately in Guest mode with JSON export/import backup.

---

## Tech Stack

- **Frontend:** React 19, React Router v7, Vite 6
- **Styling:** Custom CSS (`src/theme.css`, `src/index.css`) with CSS design tokens
- **Icons & Highlighting:** `lucide-react`, `prismjs` (Java & Python)
- **Lessons & Diagrams:** `react-markdown`, `remark-gfm`, `mermaid`
- **Backend / Sync:** Supabase PostgreSQL + `SECURITY DEFINER` RPC functions (`supabase/`)
- **Deployment:** Vite SPA build (`vercel.json` configured with SPA fallback rewrite)

---

## Project Structure

```text
├── index.html                  # App entry HTML & Google Fonts
├── package.json                # Dependencies & Vite scripts
├── vercel.json                 # Vercel SPA rewrite rules
├── vite.config.js              # Vite configuration (dev server port 3000)
├── public/
│   └── data/
│       ├── chapters.json       # 32 DSA chapters metadata
│       ├── questions.json      # 500 sequenced problems metadata
│       ├── companies.json      # 30 company problem mappings
│       ├── solutions/          # Per-chapter hints, approaches & Java/Python code
│       └── system-design/      # Lesson list (index.json) & Markdown lessons
├── supabase/
│   ├── schema.sql              # Core tables (app_users, progress, reviews, activity)
│   ├── functions.sql           # Auth & state RPC functions
│   ├── migration-v3.sql        # Stats, interview plan & user solutions schema/RPCs
│   └── migration-v4-notes.sql  # Sync for topic notes & System Design notes
└── src/
    ├── App.jsx                 # Root layout, routing & modal orchestration
    ├── main.jsx                # React root & BrowserRouter mount
    ├── index.css               # Responsive layout & glassmorphism styles
    ├── theme.css               # Light, Evening & Dark theme tokens
    ├── config/
    │   └── features.js         # Feature flags
    ├── context/
    │   └── AppContext.jsx      # Global state, Supabase sync, localStorage & export/import
    ├── services/
    │   └── api.js              # Supabase REST RPC client & PIN SHA-256 helper
    ├── components/             # Navbar, MobileNav, AuthView, ActivityCard, SolveTimer, etc.
    └── pages/                  # Dashboard, Roadmap, Question, Today, Notes, SystemDesign, Companies, Stats, Settings
```

---

## Getting Started

### Prerequisites

- **Node.js** (v18+ recommended)
- **npm**
- A **Supabase** project (optional — required for multi-device account sync; guest mode works locally)

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Create a `.env.local` file in the project root:

```env
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-anon-key

# Optional: Logo.dev token for company logos
VITE_LOGO_TOKEN=
```

### 3. Set Up Supabase Database (If Using Account Sync)

Run the SQL scripts in your Supabase SQL Editor in order:
1. `supabase/schema.sql`
2. `supabase/functions.sql`
3. `supabase/migration-v3.sql`
4. `supabase/migration-v4-notes.sql`

### 4. Run Locally

```bash
npm run dev
```

The development server runs at `http://localhost:3000` (configured in `vite.config.js`).

### 5. Build for Production

```bash
npm run build
npm run preview
```

---

## Feature Flags

Feature visibility can be toggled in `src/config/features.js`:

- `part2Questions`: Show Chapters 19–32 (Questions 301–500)
- `companies`: Enable `/companies` and `/companies/:slug`
- `companyPrep`: Show company tags and filters
- `timerStats`: Enable question solve timer and `/stats`
- `interviewPlan`: Enable interview date & target planning
- `activityV2`: Enable the 12-week activity heatmap
- `systemDesign`: Enable `/system-design` and its Home card
