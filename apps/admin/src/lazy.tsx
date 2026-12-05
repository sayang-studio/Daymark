// Parts of the management app loaded only when they open (M19): the dialogs and the editor's
// preview, which brings the whole presentation with it. Each wrapper has the component's props.
import { Suspense, lazy, type ComponentProps } from 'react';

import type { DeckSettings as DeckSettingsNow } from './DeckSettings';
import type { Preview as PreviewNow } from './Preview';
import type { ShareDialog as ShareDialogNow } from './ShareDialog';

const DeckSettingsChunk = lazy(() =>
  import('./DeckSettings').then((m) => ({ default: m.DeckSettings })),
);
const PreviewChunk = lazy(() => import('./Preview').then((m) => ({ default: m.Preview })));
const ShareDialogChunk = lazy(() =>
  import('./ShareDialog').then((m) => ({ default: m.ShareDialog })),
);

export function DeckSettings(props: ComponentProps<typeof DeckSettingsNow>) {
  return (
    <Suspense fallback={null}>
      <DeckSettingsChunk {...props} />
    </Suspense>
  );
}

export function ShareDialog(props: ComponentProps<typeof ShareDialogNow>) {
  return (
    <Suspense fallback={null}>
      <ShareDialogChunk {...props} />
    </Suspense>
  );
}

export function Preview(props: ComponentProps<typeof PreviewNow>) {
  return (
    <Suspense fallback={<p className="hint">Loading the preview…</p>}>
      <PreviewChunk {...props} />
    </Suspense>
  );
}
