import React from 'react';
import './BrandMark.css';

export default function BrandMark({ size = 28, showText = false, className = '' }) {
  const decorative = Boolean(showText);

  return (
    <div className={`brand-mark ${className}`.trim()}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="brand-mark-svg"
        aria-hidden={decorative ? 'true' : undefined}
        role={decorative ? undefined : 'img'}
        aria-label={decorative ? undefined : 'EdgeCase'}
      >
        <rect width="64" height="64" rx="16" fill="var(--brand-tile, #1E1B4B)" />
        <rect
          x="0.75"
          y="0.75"
          width="62.5"
          height="62.5"
          rx="15.25"
          stroke="var(--brand-ring, transparent)"
          strokeWidth="1.5"
        />
        <path
          d="M22 16V48M22 16H44M22 32H38M22 48H44"
          stroke="var(--brand-glyph, #FFFFFF)"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="44" cy="16" r="4.5" fill="var(--brand-glyph, #FFFFFF)" />
        <circle cx="38" cy="32" r="4.5" fill="var(--brand-node, #A5B4FC)" />
        <circle cx="44" cy="48" r="4.5" fill="var(--brand-glyph, #FFFFFF)" />
      </svg>
      {showText && <span className="brand-wordmark">EdgeCase</span>}
    </div>
  );
}
