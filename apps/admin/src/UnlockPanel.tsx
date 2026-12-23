// The one-time unlock (M52), under Settings → Limits: selling more room, more decks and
// inviting editors.
import type { InstanceSettings } from '@daymark/core';
import { useEffect, useState } from 'react';

type Unlock = InstanceSettings['unlock'];

export function UnlockPanel({
  unlock,
  onSave,
}: {
  unlock: Unlock;
  onSave: (unlock: Unlock) => Promise<void>;
}) {
  const [on, setOn] = useState(unlock.on);
  const [mb, setMb] = useState(String(unlock.storageMb));
  const [count, setCount] = useState(String(unlock.decks));
  useEffect(() => {
    setOn(unlock.on);
    setMb(String(unlock.storageMb));
    setCount(String(unlock.decks));
  }, [unlock]);
  const storageMb = Number(mb);
  const decks = Number(count);
  const invalid = [storageMb, decks].some((n) => !Number.isInteger(n) || n < 1);
  const changed = on !== unlock.on || storageMb !== unlock.storageMb || decks !== unlock.decks;
  return (
    <section className="panel form-panel" aria-label="The unlock">
      <form
        className="stacked"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) void onSave({ on, storageMb, decks });
        }}
      >
        <p className="hint">
          A one-time purchase in the Android app that gives a person more room and more decks, and
          lets them invite others to edit. Inviting people to look is always free. Whoever already
          invited editors when this is turned on keeps doing so, and admins can give it under
          People.
        </p>
        <label className="check">
          <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
          Sell the unlock
        </label>
        <div className="field-group">
          <label className="lbl" htmlFor="unlock-mb">
            Room with the unlock (MB)
          </label>
          <input
            className="field"
            id="unlock-mb"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={mb}
            onChange={(e) => setMb(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="lbl" htmlFor="unlock-decks">
            Decks with the unlock
          </label>
          <input
            className="field"
            id="unlock-decks"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            aria-describedby="unlock-decks-hint"
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
          <p className="hint" id="unlock-decks-hint" style={{ margin: 0 }}>
            Counts only while decks are limited above.
          </p>
        </div>
        {invalid && (
          <p className="notice error" role="alert">
            Use whole numbers of at least 1.
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={!changed || invalid}>
          Save
        </button>
      </form>
    </section>
  );
}
