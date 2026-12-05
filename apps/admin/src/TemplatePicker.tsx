// What a new deck starts from (M18): blank, or a template shown in its theme's own colours, as on
// the design canvas's “New deck · templates” artboard.
import { TEMPLATES, themePreset } from '@daymark/core';

import type { Start } from './first-deck';

const OPTIONS = [
  {
    id: 'blank' as const,
    name: 'Blank',
    hint: 'An empty deck; add moments yourself.',
    theme: null,
  },
  ...TEMPLATES.map((t) => ({ id: t.id, name: t.name, hint: t.hint, theme: themePreset(t.theme) })),
];

export function TemplatePicker({
  value,
  onChange,
}: {
  value: Start;
  onChange: (start: Start) => void;
}) {
  return (
    <fieldset className="radios">
      <legend className="lbl">Start from</legend>
      <div className="theme-tiles template-tiles">
        {OPTIONS.map((o) => (
          <label className="theme-tile" key={o.id}>
            <input
              type="radio"
              name="start"
              value={o.id}
              checked={value === o.id}
              onChange={() => onChange(o.id)}
            />
            {o.theme ? (
              <span
                className="theme-swatch"
                aria-hidden="true"
                style={{ background: o.theme.tokens.ink }}
              >
                <span className="template-theme" style={{ color: o.theme.tokens.label }}>
                  {o.theme.name}
                </span>
                <span className="theme-rule" style={{ background: o.theme.tokens.accent }} />
              </span>
            ) : (
              <span className="theme-swatch blank-swatch" aria-hidden="true">
                <span className="template-theme">Default</span>
              </span>
            )}
            <span className="theme-name">
              {o.name}
              <small>{o.hint}</small>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
