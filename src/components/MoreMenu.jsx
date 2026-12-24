import React, { useState, useRef, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Briefcase, Layers, BarChart2, Settings as SettingsIcon, ChevronDown, MoreHorizontal } from 'lucide-react';
import { FEATURES } from '../config/features';

const MORE_LINKS = [
  FEATURES.companies && { to: '/companies', label: 'Companies', icon: Briefcase },
  FEATURES.systemDesign && { to: '/system-design', label: 'System Design', icon: Layers },
  { to: '/stats', label: 'Stats', icon: BarChart2 },
  { to: '/settings', label: 'Settings', icon: SettingsIcon }
].filter(Boolean);

// The last navigation item, shared by the top bar and the phone bottom bar
export default function MoreMenu({ mobile = false }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);
  const isActive = MORE_LINKS.some(l => pathname.startsWith(l.to));

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e) => {
      if (!wrapRef.current?.contains(e.target)) setOpen(false);
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className={`more-menu ${mobile ? 'more-menu-mobile' : ''}`}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(o => !o)}
        className={`${mobile ? 'mobile-bottom-item' : 'nav-pill'} ${isActive ? 'active' : ''}`}
        aria-expanded={open}
      >
        {mobile ? (
          <>
            <MoreHorizontal size={18} />
            <span className="mobile-bottom-label">More</span>
          </>
        ) : (
          <>
            <span>More</span>
            <ChevronDown size={14} className="more-menu-chevron" />
          </>
        )}
      </button>

      {open && (
        <div className="more-menu-panel">
          {MORE_LINKS.map(({ to, label, icon: Icon }) => {
            const current = pathname.startsWith(to);
            return (
              <Link
                key={to}
                to={to}
                onClick={() => setOpen(false)}
                className={`more-menu-link ${current ? 'active' : ''}`}
                aria-current={current ? 'page' : undefined}
              >
                <Icon size={18} />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
