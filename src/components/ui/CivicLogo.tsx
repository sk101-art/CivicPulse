import React from 'react';

interface CivicLogoProps {
  className?: string;
  size?: number;
  showSubtitle?: boolean;
  /** Hide the wordmark (emblem only), e.g. in a tight mobile header. */
  emblemOnly?: boolean;
}

/**
 * The CivicPulse mark: a "C" for civic, with a pulse running through it — the city's condition,
 * read by its citizens. Deep teal tile, cream C, terracotta pulse (the app's palette).
 * The same drawing is used for the app icons in public/icons (see public/icons/icon.svg).
 */
export function CivicEmblem({
  size = 40,
  className = '',
  animated = false,
}: {
  size?: number;
  className?: string;
  /** Draw the C and the pulse on (used by the launch screen). */
  animated?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${animated ? 'cp-emblem-animated' : ''} ${className}`}
      role="img"
      aria-label="CivicPulse"
    >
      <rect width="512" height="512" rx="116" fill="#355858" />
      <path
        className="cp-emblem-c"
        d="M352 168 A136 136 0 1 0 352 344"
        stroke="#F3F2EB"
        strokeWidth="44"
        strokeLinecap="round"
      />
      <polyline
        className="cp-emblem-pulse"
        points="214,256 252,256 274,206 302,306 324,256 388,256"
        stroke="#E3A48F"
        strokeWidth="26"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CivicLogo({ className = '', size = 40, showSubtitle = true, emblemOnly = false }: CivicLogoProps) {
  return (
    <div className={`flex items-center gap-3 select-none ${className}`}>
      <CivicEmblem size={size} />
      {!emblemOnly && (
        <div className="flex flex-col justify-center">
          <span className="font-body font-bold text-[#293732] tracking-tight text-[21px] leading-tight">
            Civic<span className="text-[#355858]">Pulse</span>
          </span>
          {showSubtitle && (
            <span className="text-[10px] font-mono font-medium tracking-[0.26em] text-[#65736B] uppercase leading-none mt-1">
              Civic Atlas
            </span>
          )}
        </div>
      )}
    </div>
  );
}
