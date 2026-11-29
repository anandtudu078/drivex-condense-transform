import type { CSSProperties } from 'react';

/**
 * Single stroke-icon set. Inline SVG keeps the bundle small and lets every
 * icon inherit `currentColor`, so icons adapt to tone and theme automatically.
 */
export type IconName =
  | 'vehicle'
  | 'pulse'
  | 'shield'
  | 'alert'
  | 'inbox'
  | 'refresh'
  | 'search'
  | 'sun'
  | 'moon'
  | 'close'
  | 'chevron'
  | 'activity'
  | 'database'
  | 'radio'
  | 'arrow-up'
  | 'arrow-down'
  | 'wand'
  | 'send'
  | 'map'
  | 'sparkles'
  | 'target'
  | 'globe'
  | 'mic';

const PATHS: Record<IconName, string> = {
  vehicle:
    'M5 17h14M6.5 17a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm11 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM4 14l1.6-4.8A2 2 0 0 1 7.5 8h9a2 2 0 0 1 1.9 1.2L20 14M4 14h16',
  pulse: 'M3 12h4l2.5-6 4 12L16 12h5',
  shield: 'M12 3 5 6v6c0 4.2 2.9 7.4 7 9 4.1-1.6 7-4.8 7-9V6l-7-3Z',
  alert: 'M12 9v4m0 3h.01M10.3 4.3 2.6 17.4A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.6L13.7 4.3a2 2 0 0 0-3.4 0Z',
  inbox: 'M4 13h4l1.5 2.5h5L16 13h4M4 13V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7m-16 0 1.8 5.2A2 2 0 0 0 7.7 20h8.6a2 2 0 0 0 1.9-1.8L20 13',
  refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6',
  search: 'm20 20-4.2-4.2M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  sun: 'M12 4V2m0 20v-2m8-8h2M2 12h2m13.7-5.7 1.4-1.4M4.9 19.1l1.4-1.4m11.4 0 1.4 1.4M4.9 4.9l1.4 1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  moon: 'M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z',
  close: 'm6 6 12 12M18 6 6 18',
  chevron: 'm9 6 6 6-6 6',
  activity: 'M4 19V9m5 10V5m5 14v-7m5 7V8',
  database:
    'M12 8c4.4 0 8-1.1 8-2.5S16.4 3 12 3 4 4.1 4 5.5 7.6 8 12 8Zm8-2.5v13c0 1.4-3.6 2.5-8 2.5s-8-1.1-8-2.5v-13M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5',
  radio: 'M8.5 15.5a5 5 0 0 1 0-7m7 7a5 5 0 0 0 0-7M5 18.5a9 9 0 0 1 0-13m14 13a9 9 0 0 0 0-13',
  'arrow-up': 'M12 19V5m0 0-6 6m6-6 6 6',
  'arrow-down': 'M12 5v14m0 0 6-6m-6 6-6-6',
  wand: 'm15 4 1 2 2 1-2 1-1 2-1-2-2-1 2-1 1-2ZM4 20l9-9M14 14l2 2',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z',
  map: 'm9 4 6 2 6-2v14l-6 2-6-2-6 2V6l6-2Zm0 0v14m6-12v14',
  sparkles:
    'm12 3 1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z',
  target: 'M12 3v3m0 12v3M3 12h3m12 0h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  globe:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-18c2.4 2.4 3.8 5.5 3.8 9S14.4 18.6 12 21m0-18C9.6 5.4 8.2 8.5 8.2 12s1.4 6.6 3.8 9M3.4 9h17.2M3.4 15h17.2',
  mic: 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm7-4a7 7 0 0 1-14 0m7 7v3m-3 0h6',
};

export interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
  strokeWidth?: number;
  style?: CSSProperties;
}

export function Icon({ name, size = 16, className, strokeWidth = 1.7, style }: IconProps) {
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={style}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
