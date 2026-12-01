'use client';

import { useRouter as useNextRouter, useParams, usePathname } from 'next/navigation';
import type { NavigateOptions } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { SUPPORTED_LOCALES, DEFAULT_LOCALE, isValidLocale } from './locales';
import type { Locale } from './locales';

// Re-export everything from locales for convenience
export { SUPPORTED_LOCALES, DEFAULT_LOCALE, isValidLocale };
export type { Locale };

// Re-export hooks that don't need locale wrapping
export { useParams, usePathname };

/**
 * Returns the current locale from the URL [locale] segment.
 */
export function useLocale(): Locale {
  const params = useParams();
  const locale = params?.locale as string;
  return isValidLocale(locale) ? locale : DEFAULT_LOCALE;
}

/**
 * Drop-in replacement for next/navigation's useRouter.
 * Automatically prefixes push/replace paths with the current locale.
 */
export function useRouter() {
  const router = useNextRouter();
  const locale = useLocale();

  return {
    ...router,
    push: (path: string, options?: NavigateOptions) => {
      return router.push(localizePath(path, locale), options);
    },
    replace: (path: string, options?: NavigateOptions) => {
      return router.replace(localizePath(path, locale), options);
    },
  };
}

const LOCALE_SWITCH_SCROLL_KEY = 'probook:locale-switch-scroll';

/**
 * Show the page being read in another language: the same path, query and
 * anchor under the new locale, and the same scroll position once it loads.
 *
 * A full load on purpose: pages are rendered per language on the server, and
 * i18n, <html lang> and the metadata are set from the URL on load, so a
 * client-side push would keep part of the old language.
 */
export function switchLocale(next: Locale) {
  const { pathname, search, hash } = window.location;
  const segments = pathname.split('/');
  if (isValidLocale(segments[1])) segments[1] = next;
  else segments.splice(1, 0, next);
  const path = pathname === '/' ? `/${next}` : segments.join('/');
  const root = scrollRoot();
  const y = root ? root.scrollTop : window.scrollY;
  try {
    sessionStorage.setItem(LOCALE_SWITCH_SCROLL_KEY, JSON.stringify({ path, y }));
  } catch {
    // Storage blocked: the page opens at the top, nothing worse.
  }
  window.location.assign(path + search + hash);
}

/**
 * The element that scrolls the page, when it is not the window: the app and
 * admin layouts are one screen tall and scroll their <main>, marked with
 * `data-scroll-root`.
 */
function scrollRoot(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-scroll-root]');
}

/** How long a restore keeps waiting for the page to grow tall enough. */
const RESTORE_WINDOW_MS = 4000;

/**
 * Put the reader back where they were before switching language. Called once
 * on load; does nothing unless this load is the one switchLocale started.
 *
 * The page is not all there at once: the app renders its layout only after
 * the session check, and its pages grow as their data arrives. So the
 * position is reapplied on every frame — as far down as the page allows so
 * far — until it is reached or the window runs out. Any scroll, tap or key
 * from the reader ends it: from then on the position is theirs.
 */
export function restoreLocaleSwitchScroll() {
  let saved: { path?: string; y?: number } | null = null;
  try {
    const raw = sessionStorage.getItem(LOCALE_SWITCH_SCROLL_KEY);
    sessionStorage.removeItem(LOCALE_SWITCH_SCROLL_KEY);
    saved = raw ? JSON.parse(raw) : null;
  } catch {
    return;
  }
  const y = saved?.y;
  if (saved?.path !== window.location.pathname || typeof y !== 'number' || y <= 0) return;

  const deadline = performance.now() + RESTORE_WINDOW_MS;
  const inputs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  let stopped = false;
  const stop = () => {
    stopped = true;
    for (const type of inputs) window.removeEventListener(type, stop, true);
  };
  for (const type of inputs) window.addEventListener(type, stop, { capture: true, passive: true });

  const step = () => {
    if (stopped) return;
    const root = scrollRoot();
    const current = root ? root.scrollTop : window.scrollY;
    if (Math.abs(current - y) > 1) {
      if (root) root.scrollTop = y;
      else window.scrollTo({ top: y, behavior: 'instant' });
    }
    const reached = Math.abs((root ? root.scrollTop : window.scrollY) - y) <= 1;
    if (reached || performance.now() > deadline) stop();
    else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * Prefix a path with the locale, unless it already has one.
 */
export function localizePath(path: string, locale: string): string {
  // Don't prefix external URLs, hash links, or already-localized paths
  if (path.startsWith('http') || path.startsWith('#')) return path;

  // Check if path already starts with a locale segment
  for (const loc of SUPPORTED_LOCALES) {
    if (path === `/${loc}` || path.startsWith(`/${loc}/`)) {
      return path;
    }
  }

  // Ensure path starts with /
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `/${locale}${normalizedPath}`;
}
