// The account's “Your storage” (M38): what this person keeps here, against the quotas admins set.
import {
  MAKE_ROOM,
  formatBytes,
  hasQuotas,
  type QuotaStatus,
  type UnlockStatus,
} from '@daymark/core';
import { useEffect, useState } from 'react';

import { api } from './api';

const MB = 1024 * 1024;

const count = (n: number, limit: number | null) =>
  limit === null ? String(n) : `${String(n)} of ${String(limit)}`;

export function StoragePanel() {
  const [status, setStatus] = useState<QuotaStatus | null>(null);
  const [unlock, setUnlock] = useState<UnlockStatus | null>(null);
  useEffect(() => {
    // Without an answer the panel stays away: it only informs.
    api.myUsage().then(setStatus, () => undefined);
    api.myUnlock().then(setUnlock, () => undefined);
  }, []);
  if (!status) return null;
  const { usage, quotas } = status;
  const limit = quotas.storageMb === null ? null : quotas.storageMb * MB;
  const share = limit ? Math.min(1, usage.bytes / limit) : 0;
  return (
    <section className="panel form-panel" aria-label="Your storage">
      <h2>Your storage</h2>
      {limit !== null && (
        <div className="field-group" style={{ gap: 8 }}>
          <div className="setting">
            <span className="setting-title">
              {formatBytes(usage.bytes)} of {formatBytes(limit)} used
            </span>
            <span className="hint">{formatBytes(Math.max(0, limit - usage.bytes))} left</span>
          </div>
          <div
            className={share >= 1 ? 'meter full' : 'meter'}
            role="meter"
            aria-label="Storage used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
          >
            <span style={{ width: `${String(share * 100)}%` }} />
          </div>
        </div>
      )}
      <dl className="usage-stats">
        {limit === null && (
          <div>
            <dt>Storage</dt>
            <dd>{formatBytes(usage.bytes)}</dd>
          </div>
        )}
        <div>
          <dt>Decks</dt>
          <dd>{count(usage.decks, quotas.decks)}</dd>
        </div>
        <div>
          <dt>Photographs</dt>
          <dd>{count(usage.photos, quotas.photos)}</dd>
        </div>
        <div>
          <dt>Videos</dt>
          <dd>{count(usage.videos, quotas.videos)}</dd>
        </div>
      </dl>
      <p className="hint" style={{ margin: 0 }}>
        Photographs you upload count here, whichever deck shows them.
        {hasQuotas(quotas) ? ` ${MAKE_ROOM}` : ''}
      </p>
      {unlock?.on && (
        <p className="hint" style={{ margin: 0 }}>
          {unlockWords(unlock)}
        </p>
      )}
    </section>
  );
}

/** What the one-time unlock (M52) means for this person. */
export function unlockWords(unlock: UnlockStatus): string {
  const decks = unlock.decks ? ` and ${String(unlock.decks)} decks` : '';
  const room = `${formatBytes(unlock.storageMb * MB)} of room${decks}`;
  if (unlock.unlocked === 'paid') {
    return `Daymark is unlocked: ${room}, and you can invite people to edit your decks.`;
  }
  if (unlock.unlocked) return `You can invite people to edit your decks, with ${room}.`;
  return `Need more room, or someone to edit with you? A one-time purchase in the Android app unlocks ${room}, and inviting others to edit. Sharing a link to look is always free.`;
}
