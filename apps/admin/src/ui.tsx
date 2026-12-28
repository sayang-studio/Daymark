// Small shared pieces of the management app's interface: icons, the brand mark, switches.
import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { Provider } from './api';
import { Link } from './router';

/** Icons from the design canvas; decorative, so hidden from screen readers. */
const PATHS = {
  back: 'M15 6l-6 6 6 6',
  plus: 'M12 5v14M5 12h14',
  play: 'M5 4l14 8-14 8z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  copy: 'M8 8h12v12H8zM16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  close: 'M6 6l12 12M18 6L6 18',
  people:
    'M9 11a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM3.5 19c.8-3.2 3-5 5.5-5s4.7 1.8 5.5 5M17 11.4a2.4 2.4 0 1 0 0-4.8M15.5 14.2c2.4.2 4.2 1.8 5 4.8',
  check: 'M5 12l5 5L20 7',
  key: 'M8 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM10.8 10.8L20 20M16 16l2-2M18.5 18.5l2-2',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  upload: 'M12 20V9M7 14l5-5 5 5M5 4h14',
  next: 'M9 6l6 6-6 6',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  print:
    'M7 9V3h10v6M5 9h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M7 18H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2M7 14h10v7H7z',
  palette:
    'M12 3a9 9 0 1 0 0 18c2 0 2-2 1-3s0-3 2-3h3a3 3 0 0 0 3-3c0-5-4-9-9-9zM8 10h.01M12 7.5h.01M16 9.5h.01',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  route: 'M5 19c0-8 14-6 14-14M5 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM19 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  gift: 'M4 10h16v10H4zM3 7h18v3H3zM12 7v13',
  repeat: 'M5 11a7 7 0 0 1 12-4l2 2M19 5v4h-4M19 13a7 7 0 0 1-12 4l-2-2M5 19v-4h4',
  tv: 'M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 20h8M12 16v4',
  phone: 'M9 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11.5 18h1',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9h.01',
  video: 'M5 6h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM16 10l5-3v10l-5-3',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
} as const;

export function Icon({ name, size = 18 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The sign-in providers' own marks, in their own colours (tokens in styles.css); decorative. */
export function ProviderLogo({ provider, size = 20 }: { provider: Provider; size?: number }) {
  return (
    <svg
      className="provider-logo"
      width={size}
      height={size}
      viewBox={provider === 'google' ? '0 0 48 48' : '0 0 24 24'}
      aria-hidden="true"
    >
      {LOGOS[provider].map(([fill, d]) => (
        <path key={fill} style={{ fill }} d={d} />
      ))}
    </svg>
  );
}

const LOGOS: Record<Provider, (readonly [fill: string, d: string])[]> = {
  google: [
    [
      'var(--google-red)',
      'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z',
    ],
    [
      'var(--google-blue)',
      'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z',
    ],
    [
      'var(--google-yellow)',
      'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z',
    ],
    [
      'var(--google-green)',
      'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z',
    ],
  ],
  facebook: [
    [
      'var(--facebook-blue)',
      'M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z',
    ],
  ],
  github: [
    [
      'currentColor',
      'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12',
    ],
  ],
};

export function Dots() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="19" cy="12" r="1.6" />
    </svg>
  );
}

export function Grip() {
  return (
    <svg width="12" height="18" viewBox="0 0 12 18" fill="currentColor" aria-hidden="true">
      {[3, 9, 15].flatMap((y) => [
        <circle key={`a${String(y)}`} cx="3" cy={y} r="1.4" />,
        <circle key={`b${String(y)}`} cx="9" cy={y} r="1.4" />,
      ])}
    </svg>
  );
}

/** Daymark's mark: a sunrise photograph on a card, the browser tab's own icon. */
export function Mark({ size = 28 }: { size?: number }) {
  return <img src="/icon.svg" width={size} height={size} alt="" />;
}

export function Brand({ size = 28 }: { size?: number }) {
  return (
    <Link to="/" className="brand">
      <Mark size={size} />
      <span>Daymark</span>
    </Link>
  );
}

export function Switch({
  on,
  label,
  onChange,
  disabled = false,
}: {
  on: boolean;
  label: string;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="switch"
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
    />
  );
}

/** A modal `<dialog>`, opened while mounted; Escape and the backdrop close it. */
export function Dialog({
  label,
  onClose,
  children,
  wide = false,
  className = '',
  keepOnBackdrop = false,
  locked = false,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** More classes: `sheet` rises from the bottom of a phone, `dialog-full` fills the screen. */
  className?: string;
  /** Stays open when the page behind it is clicked, for something shown only once. */
  keepOnBackdrop?: boolean;
  /** Closes only by its own buttons, for something lost once it closes. */
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={['dialog', wide ? 'dialog-wide' : '', className].filter(Boolean).join(' ')}
      aria-label={label}
      onCancel={(e) => {
        // A file input's own `cancel` bubbles here too (Firefox fires it); only Escape closes.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (!locked) onClose();
      }}
      onClose={(e) => {
        // Chrome closes at a second Escape whatever `cancel` says; a locked one opens again.
        if (locked && e.target === ref.current && ref.current.isConnected) ref.current.showModal();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !keepOnBackdrop && !locked) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

/** Phones and other narrow screens, where the editor stacks into one column (M19). */
export const PHONE = '(max-width: 720px)';

/** Whether a media query matches, following changes (a turned phone, a resized window). */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** Polite announcements for screen readers, e.g. after a reorder. */
export function announce(text: string): void {
  const el = document.getElementById('live');
  if (el) el.textContent = text;
}

/** An image that falls back to a quiet gradient when its address doesn't load. */
export function Photo({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (failed) {
    return (
      <span
        className={`scene ${className ?? ''}`}
        role={alt ? 'img' : undefined}
        aria-label={alt || undefined}
        style={{ background: 'var(--scene-dusk)' }}
      />
    );
  }
  // Not dragged itself: a list's item is, and Safari gives up on a picture that hasn't loaded.
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

/** A line's name and, under it, how it stands. */
export function RowText({
  title,
  status,
  id,
  ok = false,
}: {
  title: string;
  status: ReactNode;
  id?: string;
  ok?: boolean;
}) {
  return (
    <div className="row-text">
      <strong>{title}</strong>
      <span className={ok ? 'hint ok' : 'hint'} id={id}>
        {status}
      </span>
    </div>
  );
}
