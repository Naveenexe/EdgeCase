import React, { useState, useEffect } from 'react';
import { List } from 'lucide-react';
import './notes-view.css';

export default function NoteToc({ items = [] }) {
  const [activeId, setActiveId] = useState(() => (items[0]?.id ? items[0].id : ''));

  useEffect(() => {
    if (!items || items.length < 2) return;
    setActiveId(items[0]?.id || '');

    const elements = items
      .map((item) => document.getElementById(item.id))
      .filter(Boolean);

    if (elements.length === 0 || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const visibleMap = new Map();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          visibleMap.set(entry.target.id, entry.isIntersecting);
        });
        const firstVisible = items.find((item) => visibleMap.get(item.id));
        if (firstVisible) {
          setActiveId(firstVisible.id);
        }
      },
      {
        rootMargin: '-96px 0px -55% 0px',
        threshold: 0.05
      }
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [items]);

  if (!items || items.length < 2) {
    return null;
  }

  const handleJump = (e, id) => {
    e.preventDefault();
    const target = document.getElementById(id);
    if (!target) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({
      behavior: prefersReduced ? 'auto' : 'smooth',
      block: 'start'
    });
    setActiveId(id);
  };

  return (
    <nav className="nv-toc" aria-label="On this page">
      <div className="nv-toc-header">
        <List size={14} aria-hidden="true" />
        <span>On this page</span>
      </div>
      <div className="nv-toc-list">
        {items.map((item) => {
          const isActive = activeId === item.id;
          return (
            <a
              key={item.id}
              href={`#${item.id}`}
              onClick={(e) => handleJump(e, item.id)}
              className={`nv-toc-link ${isActive ? 'is-active' : ''}`}
            >
              {item.title}
            </a>
          );
        })}
      </div>
    </nav>
  );
}
