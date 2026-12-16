import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import { App } from './App';
import './index.css';

const StaffApp = lazy(() => import('./staff/StaffApp').then((mod) => ({ default: mod.StaffApp })));
const TvApp = lazy(() => import('./tv/TvApp').then((mod) => ({ default: mod.TvApp })));
const HostApp = lazy(() => import('./host/HostApp').then((mod) => ({ default: mod.HostApp })));

const queryClient = new QueryClient();
const root = document.getElementById('root');
if (!root) throw new Error('missing root');
const path = window.location.pathname;
if (path === '/j') {
  void fetch('/api/join-link')
    .then((res) => res.json())
    .then((body: { joinUrl?: string }) => {
      if (body.joinUrl) window.location.replace(body.joinUrl);
    })
    .catch(() => undefined);
}
const screen = path.startsWith('/tv') ? (
  <TvApp />
) : path.startsWith('/staff') ? (
  <StaffApp />
) : path.startsWith('/host') || path.startsWith('/local-admins') ? (
  <HostApp />
) : (
  <App />
);
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Suspense fallback={<p className="p-6 text-amber-100">…</p>}>{screen}</Suspense>
    </QueryClientProvider>
  </StrictMode>,
);
