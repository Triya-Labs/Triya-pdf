// Mounts the dialogs of stamp sources, collections and Place on Pages
// (M16-15, D-98): their chunk is loaded when the first of them opens.
import { lazy, Suspense } from 'react';
import { useSources } from './sourceStore';

const SourceDialogs = lazy(() => import('./SourceDialogs'));

export function StampSources() {
  const open = useSources(
    (s) => s.naming !== null || s.exporting !== null || s.deletingSet !== null || s.pages !== null,
  );
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <SourceDialogs />
    </Suspense>
  );
}
