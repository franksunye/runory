import { useMemo, useSyncExternalStore, type ComponentProps } from 'react';
import { locale } from './adapters';

// Hash routing keeps guest navigation on the same document, including Back,
// refresh and opening a record in another tab. Never route to an app origin.
const allowed = /^\/w\/acme\/(?:planning|dashboard|work-orders(?:\/order-\d+)?|companies(?:\/customer-\d+)?|service-visits(?:\/visit-\d+)?)(?:\?[^#]*)?$/;
const start = '/w/acme/planning';
function currentRoute() {
  const route = location.hash.slice(1);
  return allowed.test(route) ? route : start;
}
function subscribe(fn: () => void) {
  window.addEventListener('hashchange', fn);
  return () => window.removeEventListener('hashchange', fn);
}
function useRoute() {
  return useSyncExternalStore(subscribe, currentRoute);
}
export function usePathname() { return useRoute().split('?')[0]; }
export function useParams() {
  const [, , workspaceId, objectKey, id] = usePathname().split('/');
  return useMemo(() => ({workspaceId, objectKey, id}), [workspaceId, objectKey, id]);
}
export function useSearchParams() {
  const query = useRoute().split('?')[1] ?? '';
  return useMemo(() => {
    // Share only list navigation state. App-only actions such as dispatch,
    // editing or customer handoff are never requested by the guest router.
    const allowedParams = new URLSearchParams();
    for (const [key,value] of new URLSearchParams(query)) {
      if (key === 'q' || key === 'sort' || /^filter\.[a-z_]+$/.test(key)) allowedParams.set(key,value);
    }
    return allowedParams;
  }, [query]);
}
function to(href: string, replace: boolean) {
  if (!allowed.test(href)) return;
  const changed = currentRoute().split('?')[0] !== href.split('?')[0];
  if (replace) history.replaceState(null, '', '#' + href);
  else history.pushState(null, '', '#' + href);
  window.dispatchEvent(new Event('hashchange'));
  if (changed) window.scrollTo(0, 0);
}
const router = { push: (href:string) => to(href, false), replace: (href:string) => to(href, true),
  back: () => history.back(), refresh: () => location.reload(), prefetch: () => undefined };
export function useRouter() { return router; }
export default function Link({href, children, prefetch: _, ...props}: ComponentProps<'a'> & {prefetch?:boolean}) {
  if (href === '/') return <a {...props} href={'/' + locale + '/'}>{children}</a>;
  if (!href || !allowed.test(href)) return <span>{children}</span>;
  return <a {...props} href={'#' + href}>{children}</a>;
}
