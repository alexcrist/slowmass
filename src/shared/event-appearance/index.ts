// Persist only curated IDs. Neither hosts nor link previews can supply CSS,
// font URLs, or other executable presentation data.
export const themes = [
  'original',
  'disco',
  'pool',
  'golden-hour',
  'starlight',
] as const;
export const fontPairings = [
  'original',
  'handwritten',
  'classic',
  'bungee-shade',
  'monoton',
  'fascinate-inline',
  'rubik-wet-paint',
] as const;
export type Theme = (typeof themes)[number];
export type FontPairing = (typeof fontPairings)[number];
export type EventAppearance = {
  theme: Theme;
  fontPairing: FontPairing;
};
export const originalAppearance: EventAppearance = {
  theme: 'original',
  fontPairing: 'original',
};
export function parseAppearance(value: unknown): EventAppearance | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { theme, fontPairing } = value as Record<string, unknown>;
  const color = themes.find((id) => id === theme);
  const font = fontPairings.find((id) => id === fontPairing);
  return color && font ? { theme: color, fontPairing: font } : null;
}
