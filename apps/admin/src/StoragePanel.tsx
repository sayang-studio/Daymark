// The account's “Your storage” (M38): what this person keeps here, against the quotas admins set.
import { formatBytes, type QuotaStatus } from '@daymark/core';
import { useEffect, useState } from 'react';

import { api } from './api';

const MB = 1024 * 1024;

const count = (n: number, limit: number | null) =>
  limit === null ? String(n) : `${String(n)} of ${String(limit)}`;

export function StoragePanel() {
  const [status, setStatus] = useState<QuotaStatus | null>(null);
  useEffect(() => {
    // Without an answer the panel stays away: it only informs.
    api.myUsage().then(setStatus, () => undefined);
  }, []);
  if (!status) return null;
  const { usage, quotas } = status;
  const limit = quotas.storageMb === null ? null : quotas.storageMb * MB;
  const share = limit ? Math.min(1, usage.bytes / limit) : 0;
  return (
    <section className="panel form-panel" aria-labelledby="storage">
      <h2 id="storage">Your storage</h2>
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
        {limit !== null || quotas.decks !== null ? ' Ask an admin for more room.' : ''}
      </p>
    </section>
  );
}
