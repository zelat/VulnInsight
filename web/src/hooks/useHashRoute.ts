import { useEffect, useState } from 'react';

export type AppRoute =
  | { name: 'root' }
  | { name: 'admin' }
  | { name: 'harness' }
  | { name: 'projects' }
  | { name: 'project-detail'; id: string }
  | { name: 'unknown' };

export function parseHash(hash: string): AppRoute {
  const raw = hash.replace(/^#/, '').trim();
  const path = raw.startsWith('/') ? raw : `/${raw}`;
  if (path === '/' || path === '') return { name: 'root' };
  if (path === '/harness' || path === '/harness/') return { name: 'harness' };
  if (path === '/admin' || path === '/admin/') return { name: 'admin' };
  if (path === '/projects' || path === '/projects/') return { name: 'projects' };
  if (path === '/connectors' || path === '/connectors/') return { name: 'projects' };
  const detail = /^\/projects\/([^/?#]+)\/?$/.exec(path);
  if (detail?.[1]) {
    try {
      return { name: 'project-detail', id: decodeURIComponent(detail[1]) };
    } catch {
      return { name: 'project-detail', id: detail[1] };
    }
  }
  return { name: 'unknown' };
}

export function navigate(hash: string): void {
  if (window.location.hash === hash) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  window.location.hash = hash;
}

export function useHashRoute(): AppRoute {
  const [route, setRoute] = useState<AppRoute>(() => parseHash(window.location.hash));

  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  return route;
}
