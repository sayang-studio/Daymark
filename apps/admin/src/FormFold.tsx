// A part of the moment form that few moments use: on a phone a row with its value, opened by a tap;
// on a wider screen simply the panel itself (M57).
import { useId, useState, type ReactNode } from 'react';

import { Icon, PHONE, useMedia } from './ui';

export function FormFold({
  icon,
  title,
  value,
  startOpen = false,
  children,
}: {
  icon: Parameters<typeof Icon>[0]['name'];
  title: string;
  /** What it is set to, read without opening it. */
  value: string;
  startOpen?: boolean;
  children: ReactNode;
}) {
  const phone = useMedia(PHONE);
  const [open, setOpen] = useState(startOpen);
  const id = useId();
  return (
    <div className={phone ? 'fold panel' : undefined}>
      {phone && (
        <button
          type="button"
          className="fold-row"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <Icon name={icon} size={20} />
          <span>
            {title}
            <small>{value}</small>
          </span>
          <Icon name={open ? 'up' : 'down'} size={20} />
        </button>
      )}
      {/* Hidden, not taken away: a half-written programme or route survives a fold and a turned phone. */}
      <div id={id} className={phone ? 'fold-body' : undefined} hidden={phone && !open}>
        {children}
      </div>
    </div>
  );
}
