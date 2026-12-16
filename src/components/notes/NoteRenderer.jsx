import React, { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Lightbulb,
  Database,
  Settings,
  AlertCircle,
  BarChart3,
  Code2,
  FlaskConical,
  BookOpen,
  CheckCircle2,
  MessageCircleQuestion,
  FileText
} from 'lucide-react';
import { parseSections } from './parseNote';
import CodeBlock from './CodeBlock';
import './notes-view.css';

const ICON_COMPONENTS = {
  Lightbulb,
  Database,
  Settings,
  AlertCircle,
  BarChart3,
  Code2,
  FlaskConical,
  BookOpen,
  CheckCircle2,
  MessageCircleQuestion,
  FileText
};

function getSafeHref(href) {
  if (!href) return '#';
  const trimmed = String(href).trim();
  if (/^(?:javascript|vbscript|data):/i.test(trimmed)) return '#';
  return trimmed;
}

function extractReactText(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractReactText).join('');
  if (React.isValidElement(node) && node.props) {
    return extractReactText(node.props.children);
  }
  return '';
}

function MarkdownBody({ content }) {
  const components = useMemo(
    () => ({
      pre({ node, children }) {
        const firstChild = node?.children?.[0];
        const classList = firstChild?.properties?.className || [];
        let language = '';
        if (Array.isArray(classList)) {
          const langClass = classList.find((c) => String(c).startsWith('language-'));
          if (langClass) {
            language = String(langClass).replace(/^language-/, '');
          }
        }
        const codeText = extractReactText(children);
        return <CodeBlock language={language} code={codeText} />;
      },
      code({ className, children, ...props }) {
        return (
          <code className={className ? `nv-inline-code ${className}` : 'nv-inline-code'} {...props}>
            {children}
          </code>
        );
      },
      p({ node, children }) {
        // Render paragraph consisting solely of a single inline code span as a dark code chip
        const meaningful = (node?.children || []).filter(
          (ch) => !(ch.type === 'text' && !ch.value?.trim())
        );
        if (
          meaningful.length === 1 &&
          meaningful[0].type === 'element' &&
          meaningful[0].tagName === 'code'
        ) {
          const chipText = meaningful[0].children
            ?.map((c) => c.value || '')
            .join('') || extractReactText(children);
          return (
            <div className="nv-condition-chip-wrap">
              <code className="nv-condition-chip">{chipText}</code>
            </div>
          );
        }
        return <p>{children}</p>;
      },
      table({ children }) {
        return (
          <div className="nv-table-wrap">
            <table>{children}</table>
          </div>
        );
      },
      a({ href, children, ...props }) {
        return (
          <a
            href={getSafeHref(href)}
            target="_blank"
            rel="noopener noreferrer"
            {...props}
          >
            {children}
          </a>
        );
      },
      img({ src, alt, ...props }) {
        const safeSrc = getSafeHref(src);
        if (safeSrc === '#') return null;
        return <img src={safeSrc} alt={alt || ''} loading="lazy" {...props} />;
      }
    }),
    []
  );

  return (
    <div className="nv-prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}

function SectionCard({ section }) {
  const IconComp = ICON_COMPONENTS[section.icon] || FileText;

  return (
    <article id={section.id} className="nv-section-card">
      <header className="nv-section-header">
        <span className="nv-section-icon" aria-hidden="true">
          <IconComp size={16} />
        </span>
        <h2 className="nv-section-title">{section.title}</h2>
      </header>
      <div className="nv-section-body">
        {section.complexityRows ? (
          <div className="nv-complexity-wrap">
            <table className="nv-complexity-table">
              <tbody>
                {section.complexityRows.map((row, idx) => (
                  <tr key={idx}>
                    <th>{row.label}</th>
                    <td>{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : section.body ? (
          <MarkdownBody content={section.body} />
        ) : (
          <p className="nv-muted-empty">Empty section</p>
        )}
      </div>
    </article>
  );
}

export default function NoteRenderer({
  value = '',
  title = '',
  compact = false,
  parsed: preParsed = null
}) {
  const parsed = useMemo(
    () => preParsed || parseSections(value, title),
    [preParsed, value, title]
  );

  if (parsed.isEmpty) {
    return (
      <div className={`nv-empty-preview ${compact ? 'is-compact' : ''}`}>
        <FileText size={22} className="nv-empty-preview-icon" />
        <p>This note is empty — switch to Edit to start writing.</p>
      </div>
    );
  }

  if (parsed.isPlainText) {
    return (
      <div className={`nv-cards-stack ${compact ? 'is-compact' : ''}`}>
        <div className="nv-plain-card">
          <div className="nv-plain-text">{parsed.intro}</div>
        </div>
      </div>
    );
  }

  if (parsed.sections.length === 0) {
    return (
      <div className={`nv-cards-stack ${compact ? 'is-compact' : ''}`}>
        <div className="nv-plain-card">
          <MarkdownBody content={parsed.intro} />
        </div>
      </div>
    );
  }

  // Group consecutive short sections into pairs when not in compact mode
  const blocks = [];
  for (let i = 0; i < parsed.sections.length; i++) {
    const curr = parsed.sections[i];
    const next = parsed.sections[i + 1];
    if (!compact && curr.isShort && next && next.isShort) {
      blocks.push({ type: 'pair', items: [curr, next], key: `${curr.id}__${next.id}` });
      i++;
    } else {
      blocks.push({ type: 'single', item: curr, key: curr.id });
    }
  }

  return (
    <div className={`nv-cards-stack ${compact ? 'is-compact' : ''}`}>
      {parsed.intro && (
        <div className="nv-plain-card">
          <MarkdownBody content={parsed.intro} />
        </div>
      )}

      {blocks.map((block) =>
        block.type === 'pair' ? (
          <div key={block.key} className="nv-pair-grid">
            <SectionCard section={block.items[0]} />
            <SectionCard section={block.items[1]} />
          </div>
        ) : (
          <SectionCard key={block.key} section={block.item} />
        )
      )}
    </div>
  );
}
