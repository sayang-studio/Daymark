// Parts of the management app loaded only when they open (M19): the dialogs (photo search too,
// M29, print M37) and the editor's preview, which brings the whole presentation with it. Each wrapper has the component's props.
import { Suspense, lazy, type ComponentProps } from 'react';

import type { DeckSettings as DeckSettingsNow } from './DeckSettings';
import type { ImportDialog as ImportDialogNow } from './ImportDialog';
import type { MembersDialog as MembersDialogNow } from './MembersDialog';
import type { PhotoSearch as PhotoSearchNow } from './PhotoSearch';
import type { Preview as PreviewNow } from './Preview';
import type { PrintDialog as PrintDialogNow } from './PrintDialog';
import type { ShareDialog as ShareDialogNow } from './ShareDialog';

const DeckSettingsChunk = lazy(() =>
  import('./DeckSettings').then((m) => ({ default: m.DeckSettings })),
);
const ImportDialogChunk = lazy(() =>
  import('./ImportDialog').then((m) => ({ default: m.ImportDialog })),
);
const MembersDialogChunk = lazy(() =>
  import('./MembersDialog').then((m) => ({ default: m.MembersDialog })),
);
const PhotoSearchChunk = lazy(() =>
  import('./PhotoSearch').then((m) => ({ default: m.PhotoSearch })),
);
const PreviewChunk = lazy(() => import('./Preview').then((m) => ({ default: m.Preview })));
const PrintDialogChunk = lazy(() =>
  import('./PrintDialog').then((m) => ({ default: m.PrintDialog })),
);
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

export function PhotoSearch(props: ComponentProps<typeof PhotoSearchNow>) {
  return (
    <Suspense fallback={null}>
      <PhotoSearchChunk {...props} />
    </Suspense>
  );
}

export function MembersDialog(props: ComponentProps<typeof MembersDialogNow>) {
  return (
    <Suspense fallback={null}>
      <MembersDialogChunk {...props} />
    </Suspense>
  );
}

export function PrintDialog(props: ComponentProps<typeof PrintDialogNow>) {
  return (
    <Suspense fallback={null}>
      <PrintDialogChunk {...props} />
    </Suspense>
  );
}

export function ImportDialog(props: ComponentProps<typeof ImportDialogNow>) {
  return (
    <Suspense fallback={null}>
      <ImportDialogChunk {...props} />
    </Suspense>
  );
}
