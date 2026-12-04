import { useState, type ReactNode } from 'react';
import { SettingsIcon } from '../../navigation/SettingsIcon';

// Each destination has an outline icon and a filled selected icon. Details in
// a filled icon are holes (even-odd fills), not white strokes, so they show
// whatever is behind the bar, including an event theme's deep navigation.
export type NavGlyph =
  | 'feed'
  | 'people'
  | 'compose'
  | 'events'
  | 'notifications'
  | 'profile'
  | 'settings';

// The move a filled icon makes as it appears.
const motions: Record<NavGlyph, string> = {
  feed: 'pop',
  people: 'tilt',
  compose: 'turn',
  events: 'flip',
  notifications: 'pop',
  profile: 'pop',
  settings: 'turn',
};

const house = 'M3 10 12 3l9 7v11h-6v-7H9v7H3Z';
const heart = 'M20 5c-3-3-6-1-8 1-2-2-5-4-8-1-4 4 1 9 8 15 7-6 12-11 8-15Z';
const person = 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM6 21v-2a6 6 0 0 1 12 0v2';
const calendar =
  'M7 3v4M17 3v4M4 10h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z';

function Svg({ children, filled }: { children: ReactNode; filled?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={24}
      height={24}
      aria-hidden="true"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

function outline(glyph: NavGlyph) {
  switch (glyph) {
    case 'feed':
      return (
        <Svg>
          <path d={house} />
        </Svg>
      );
    case 'people':
      return (
        <Svg>
          <path d="M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0" />
        </Svg>
      );
    case 'compose':
      return (
        <Svg>
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <path d="M12 8v8M8 12h8" />
        </Svg>
      );
    case 'events':
      return (
        <Svg>
          <path d={calendar} />
        </Svg>
      );
    case 'notifications':
      return (
        <Svg>
          <path d={heart} />
        </Svg>
      );
    case 'profile':
      return (
        <Svg>
          <path d={person} />
        </Svg>
      );
    case 'settings':
      return <SettingsIcon />;
  }
}

function filled(glyph: NavGlyph) {
  switch (glyph) {
    case 'feed':
      return (
        <Svg filled>
          <path d={house} />
        </Svg>
      );
    case 'people':
      // A heavier magnifier with a lightly tinted lens.
      return (
        <Svg>
          <circle
            cx="10"
            cy="10"
            r="7"
            strokeWidth="2.7"
            fill="currentColor"
            fillOpacity="0.14"
          />
          <path d="M21 21l-5.6-5.6" strokeWidth="3" />
        </Svg>
      );
    case 'compose':
      // A solid rounded square with a plus-shaped hole.
      return (
        <Svg>
          <path
            stroke="none"
            fill="currentColor"
            fillRule="evenodd"
            d="M8 2.1h8A5.9 5.9 0 0 1 21.9 8v8a5.9 5.9 0 0 1-5.9 5.9H8A5.9 5.9 0 0 1 2.1 16V8A5.9 5.9 0 0 1 8 2.1ZM10.9 7.5v3.4H7.5v2.2h3.4v3.4h2.2v-3.4h3.4v-2.2h-3.4V7.5Z"
          />
        </Svg>
      );
    case 'events':
      // A solid page with its header line and a row of days cut out.
      return (
        <Svg>
          <path
            stroke="none"
            fill="currentColor"
            fillRule="evenodd"
            d="M5 4.1h14A1.9 1.9 0 0 1 20.9 6v13a1.9 1.9 0 0 1-1.9 1.9H5A1.9 1.9 0 0 1 3.1 19V6A1.9 1.9 0 0 1 5 4.1ZM3.1 9.2v1.6h17.8V9.2ZM8.5 13.3a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 1 0 0-2.4ZM12 13.3a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 1 0 0-2.4ZM15.5 13.3a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 1 0 0-2.4Z"
          />
          <path d="M7 2.5v4M17 2.5v4" strokeWidth="2.2" />
        </Svg>
      );
    case 'notifications':
      return (
        <Svg filled>
          <path d={heart} />
        </Svg>
      );
    case 'profile':
      return (
        <Svg filled>
          <path d={`${person}Z`} />
        </Svg>
      );
    case 'settings':
      return <SettingsIcon selected />;
  }
}

// `animate` replays the filled icon's move each time it becomes selected:
// the key remounts it, and CSS runs the move on mount.
export function NavIcon({
  glyph,
  selected,
  animate,
}: {
  glyph: NavGlyph;
  selected: boolean;
  animate: boolean;
}) {
  return (
    <span
      key={selected ? 'selected' : 'idle'}
      className={
        selected && animate
          ? `nav-glyph nav-glyph-${motions[glyph]}`
          : 'nav-glyph'
      }
    >
      {selected ? filled(glyph) : outline(glyph)}
    </span>
  );
}

// The ring a selected profile photo gets, drawn around it as it appears.
export function AvatarRing({ animate }: { animate: boolean }) {
  return (
    <svg
      className={animate ? 'nav-ring nav-ring-draw' : 'nav-ring'}
      viewBox="0 0 32 32"
      width={32}
      height={32}
      aria-hidden="true"
    >
      <circle cx="16" cy="16" r="14.5" />
    </svg>
  );
}

// Icons animate only after the member moves between screens, so opening the
// app never pops the starting screen's icon.
export function useSelectionMotion(page: string) {
  const [initialPage] = useState(page);
  const [moved, setMoved] = useState(false);
  if (!moved && page !== initialPage) setMoved(true);
  return moved;
}
