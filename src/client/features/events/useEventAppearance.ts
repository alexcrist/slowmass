import { useLayoutEffect } from 'react';
import type { EventAppearance } from '../../../shared/event-appearance';
import { palettes, pairings } from './appearance';

// The mounted event page, editor or preview is the sole owner, including its dialogs.
// Root variables cover navigation portals, the document canvas and safe areas.
// Cleanup runs before the next paint, with no stored preference or late fetch
// callback that could recolor the next route.
export function useEventAppearance(appearance?: EventAppearance) {
  const theme = appearance?.theme;
  const fontPairing = appearance?.fontPairing;
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!root || !theme || !fontPairing) return;
    const palette = palettes[theme];
    const fonts = pairings[fontPairing];
    const properties: Record<string, string> = {
      '--paper': palette.paper,
      '--card': palette.card,
      '--card-line': palette.cardLine,
      '--nav': palette.nav,
      '--nav-ink': palette.navInk,
      '--surface': palette.surface,
      '--ink': palette.ink,
      '--muted': palette.muted,
      '--line': palette.line,
      '--control-line': palette.controlLine,
      '--hover': palette.hover,
      '--detail': palette.detail,
      '--brand': palette.brand,
      '--brand-hover': palette.brandHover,
      '--on-brand': palette.onBrand,
      '--danger': palette.danger,
      '--on-danger': palette.onDanger,
      '--disabled': theme === 'original' ? '#999999' : palette.hover,
      '--on-disabled': theme === 'original' ? '#ffffff' : palette.muted,
      '--overlay': palette.overlay,
      '--image-overlay': palette.imageOverlay,
      '--viewer-ink': palette.viewerInk,
      '--viewer-hover':
        theme === 'original' ? 'rgb(255 255 255 / 15%)' : palette.overlay,
      '--menu-shadow': `${palette.ink}14`,
      '--heading-font': fonts.heading,
      '--heading-weight': String(fonts.headingWeight),
      'color-scheme': palette.scheme,
    };
    const previous = Object.keys(properties).map((key) => ({
      key,
      value: root.style.getPropertyValue(key),
      priority: root.style.getPropertyPriority(key),
    }));
    const attribute = root.getAttribute('data-event-appearance');
    const fontAttribute = root.getAttribute('data-event-font');
    const themeColor = document.querySelector('meta[name="theme-color"]');
    const previousColor = themeColor?.getAttribute('content');
    root.setAttribute('data-event-appearance', theme);
    root.setAttribute('data-event-font', fontPairing);
    for (const [key, value] of Object.entries(properties))
      root.style.setProperty(key, value);
    themeColor?.setAttribute('content', palette.nav);
    return () => {
      for (const { key, value, priority } of previous) {
        if (value) root.style.setProperty(key, value, priority);
        else root.style.removeProperty(key);
      }
      if (attribute === null) root.removeAttribute('data-event-appearance');
      else root.setAttribute('data-event-appearance', attribute);
      if (fontAttribute === null) root.removeAttribute('data-event-font');
      else root.setAttribute('data-event-font', fontAttribute);
      if (previousColor != null)
        themeColor?.setAttribute('content', previousColor);
      else themeColor?.removeAttribute('content');
    };
  }, [theme, fontPairing]);
}
