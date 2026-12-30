import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Calculator,
  CheckCircle2,
  Clock,
  Code2,
  Database,
  Globe,
  Lightbulb,
  ListChecks,
  MessageCircleQuestion,
  Scale,
  Search,
  ShieldAlert
} from 'lucide-react';

const SECTION_ICONS = [
  [/^what and why/i, Lightbulb],
  [/^what must it do/i, ListChecks],
  [/^estimation/i, Calculator],
  [/^data model/i, Database],
  [/^(api design|spring boot connection)/i, Code2],
  [/^deep dive/i, Search],
  [/^failure/i, ShieldAlert],
  [/interview$/i, Clock],
  [/^real-world example/i, Globe],
  [/^trade-offs/i, Scale],
  [/^confusion trap/i, AlertTriangle],
  [/^interview tip/i, MessageCircleQuestion],
  [/^key takeaways/i, CheckCircle2],
  [/^next$/i, ArrowRight]
];

export default function LessonSection({ section, components }) {
  const Icon = SECTION_ICONS.find(([pattern]) => pattern.test(section.title))?.[1] || BookOpen;

  return (
    <section className="nv-section-card sd-lesson-section">
      {section.title && (
        <header className="nv-section-header">
          <span className="nv-section-icon" aria-hidden="true">
            <Icon size={17} />
          </span>
          <h2 className="nv-section-title">{section.title}</h2>
        </header>
      )}
      <div className="nv-section-body sd-markdown">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
          {section.body}
        </ReactMarkdown>
      </div>
    </section>
  );
}
