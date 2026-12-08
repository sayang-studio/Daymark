// Small shared pieces of the management app's interface: icons, the brand mark, switches.
import { useEffect, useRef, useState, type ReactNode } from 'react';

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
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  print:
    'M7 9V3h10v6M5 9h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M7 18H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2M7 14h10v7H7z',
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

/** Daymark's mark: a dial with a brass cross and a rose centre. */
export function Mark({ size = 24 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 28 28" aria-hidden="true">
      <circle className="ring" cx="14" cy="14" r="13" fill="none" strokeWidth="1.2" />
      <path className="cross" d="M14 5v18M5 14h18" strokeWidth="1.2" />
      <circle className="dot" cx="14" cy="14" r="3" />
    </svg>
  );
}

export function Brand({ size = 24 }: { size?: number }) {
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
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** More classes: `sheet` rises from the bottom of a phone, `dialog-full` fills the screen. */
  className?: string;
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
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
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
  return <img src={src} alt={alt} className={className} onError={() => setFailed(true)} />;
}
