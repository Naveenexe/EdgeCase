import React from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Lock, X } from 'lucide-react';

export default function TopicSidebar({
  stages = [],
  activeSlug,
  readSlugs,
  onSelectModule,
  onCloseMobile
}) {
  return (
    <div className="sd-sidebar-inner">
      <div className="sd-sidebar-header">
        <div>
          <span className="sd-sidebar-eyebrow">Curriculum</span>
          <h2 className="sd-sidebar-title">All Topics</h2>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="icon-circle-btn sd-mobile-close-btn"
            aria-label="Close topics"
          >
            <X size={18} />
          </button>
        )}
      </div>

      <div className="sd-stages-scroll">
        {stages.map((stage) => {
          const mods = stage.modules || [];
          const readyInStage = mods.filter((m) => m.status === 'ready');
          const readInStage = readyInStage.filter((m) => readSlugs.has(m.slug)).length;

          return (
            <div key={stage.stage} className="sd-stage-group">
              <div className="sd-stage-header">
                <span className="sd-stage-title">{stage.title}</span>
                <span className="sd-stage-progress">
                  {readInStage}/{readyInStage.length}
                </span>
              </div>

              <div className="sd-module-list">
                {mods.map((mod) => {
                  const isComingSoon = mod.status === 'coming-soon';
                  const isActive = mod.slug === activeSlug;
                  const isRead = readSlugs.has(mod.slug);

                  if (isComingSoon) {
                    return (
                      <div
                        key={mod.slug}
                        className="sd-module-item is-coming-soon"
                        aria-disabled="true"
                      >
                        <Lock size={14} className="sd-module-status-icon" />
                        <span className="sd-module-title">{mod.title}</span>
                        <span className="sd-soon-pill">Coming soon</span>
                      </div>
                    );
                  }

                  return (
                    <Link
                      key={mod.slug}
                      to={`/system-design/${mod.slug}`}
                      onClick={() => onSelectModule?.(mod)}
                      className={`sd-module-item ${isActive ? 'is-active' : ''} ${isRead ? 'is-read' : ''}`}
                    >
                      <span className="sd-module-status-icon">
                        {isRead ? (
                          <CheckCircle2 size={15} />
                        ) : (
                          <span className="sd-module-dot" />
                        )}
                      </span>
                      <span className="sd-module-title">{mod.title}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
