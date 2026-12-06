// Choosing a theme: a tile per theme with a small preview in its own colours and type, as on the
// themes canvas (docs/design.md). The first tile follows the deck's or the instance's choice.
import {
  fontStack,
  LOOK_KEYS,
  THEMES,
  themePreset,
  type ThemeId,
  type ThemeOverride,
} from '@daymark/core';
import { useEffect } from 'react';

import { loadFonts } from './fonts';

export type ThemeChoice = ThemeId | 'inherit';

/**
 * A theme layer with `choice` picked: the layer's own colour, font and motion tweaks go, so the
 * theme shows as designed; its countdown layout, slides and Ken Burns switch stay.
 */
export function withTheme(layer: ThemeOverride, choice: ThemeChoice): ThemeOverride {
  const keep = Object.fromEntries(
    Object.entries(layer).filter(
      ([key]) => key !== 'preset' && !(LOOK_KEYS as readonly string[]).includes(key),
    ),
  );
  return choice === 'inherit' ? keep : { ...keep, preset: choice };
}

export function ThemePicker({
  name,
  legend,
  hint,
  value,
  inherited,
  inheritLabel,
  compact = false,
  onChange,
}: {
  /** The radio group's name, unique on the page. */
  name: string;
  legend: string;
  hint: string;
  value: ThemeChoice;
  /** The theme the first tile stands for. */
  inherited: ThemeId;
  /** The first tile's name; without one there is no such tile and `inherit` shows `inherited`. */
  inheritLabel?: string;
  /** A field's label for a heading, inside a dialog or a panel with its own heading. */
  compact?: boolean;
  onChange: (choice: ThemeChoice) => void;
}) {
  useEffect(
    () =>
      loadFonts(
        THEMES.flatMap((t) => [
          t.tokens.display,
          t.tokens.digits === 'display' ? t.tokens.display : t.tokens.body,
        ]),
      ),
    [],
  );

  const checked = value === 'inherit' && !inheritLabel ? inherited : value;
  const options = [
    ...(inheritLabel
      ? [
          {
            id: 'inherit' as const,
            label: inheritLabel,
            hint: themePreset(inherited).name,
            tokens: themePreset(inherited).tokens,
          },
        ]
      : []),
    ...THEMES.map((t) => ({ id: t.id, label: t.name, hint: t.hint, tokens: t.tokens })),
  ];

  return (
    <fieldset className="radios">
      <legend>
        {compact ? <span className="lbl">{legend}</span> : <h2 style={{ margin: 0 }}>{legend}</h2>}
        {/* Its own line: after the short label it would otherwise run on as “ThemeColours…”. */}
        <span className="hint" style={{ display: 'block' }}>
          {hint}
        </span>
      </legend>
      <div className="theme-tiles">
        {options.map((o) => {
          const t = o.tokens;
          const head = t.headline === 'sans' ? t.body : t.display;
          const digits = t.digits === 'display' ? t.display : t.body;
          return (
            <label className="theme-tile" key={o.id}>
              <input
                type="radio"
                name={name}
                value={o.id}
                checked={checked === o.id}
                onChange={() => onChange(o.id)}
              />
              {/* The theme's own colours and faces, so each tile shows what it gives. */}
              <span className="theme-swatch" aria-hidden="true" style={{ background: t.ink }}>
                <span
                  style={{
                    color: t.text,
                    fontFamily: fontStack(head),
                    fontStyle: t.headline === 'serif-italic' ? 'italic' : 'normal',
                    fontWeight: t.headline === 'sans' ? 300 : 500,
                  }}
                  className="theme-aa"
                >
                  Aa
                </span>
                <span className="theme-count">
                  <span
                    style={{
                      color: t.text,
                      fontFamily: fontStack(digits),
                      fontWeight: t.digits === 'light' ? 300 : 500,
                    }}
                  >
                    42
                  </span>
                  <span className="theme-rule" style={{ background: t.accent }} />
                </span>
              </span>
              <span className="theme-name">
                {o.label}
                <small>{o.hint}</small>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
