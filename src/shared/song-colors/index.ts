// Colors for a song post, taken from its album cover: always a light
// background from the cover's lighter colors, with text from its darker ones.
// The composer derives them; the server accepts only readable combinations.
export type SongColors = { background: string; ink: string; muted: string };
type Rgb = [number, number, number];
// Lightness, chroma and hue in OKLCH, where equal steps look equal.
type Lch = [number, number, number];

const toLinear = (value: number) => {
  const channel = value / 255;
  return channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (value: number) =>
  Math.round(
    255 *
      Math.min(
        1,
        Math.max(
          0,
          value <= 0.0031308
            ? 12.92 * value
            : 1.055 * value ** (1 / 2.4) - 0.055,
        ),
      ),
  );
function toLch(color: Rgb): Lch {
  const [r, g, b] = color.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    Math.hypot(a, bb),
    Math.atan2(bb, a),
  ];
}
// Reduces chroma until the color fits in sRGB.
function toRgb([lightness, chroma, hue]: Lch): Rgb {
  for (let c = Math.max(0, chroma); ; c = Math.max(0, c - 0.005)) {
    const a = c * Math.cos(hue);
    const b = c * Math.sin(hue);
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const channels: Rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    if (c === 0 || channels.every((value) => value > -0.001 && value < 1.001))
      return channels.map(fromLinear) as Rgb;
  }
}
const toHex = (color: Rgb) =>
  `#${color.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
const fromHex = (color: string): Rgb => [
  parseInt(color.slice(1, 3), 16),
  parseInt(color.slice(3, 5), 16),
  parseInt(color.slice(5, 7), 16),
];
const luminance = (color: Rgb) =>
  0.2126 * toLinear(color[0]) +
  0.7152 * toLinear(color[1]) +
  0.0722 * toLinear(color[2]);
function contrast(first: Rgb, second: Rgb) {
  const [dark, light] = [luminance(first), luminance(second)].sort(
    (a, b) => a - b,
  );
  return (light + 0.05) / (dark + 0.05);
}

const distance = (first: Lch, second: Lch) =>
  Math.hypot(
    first[0] - second[0],
    first[1] * Math.cos(first[2]) - second[1] * Math.cos(second[2]),
    first[1] * Math.sin(first[2]) - second[1] * Math.sin(second[2]),
  );

export const neutralSongColors: SongColors = {
  background: '#e5e5e5',
  ink: '#171717',
  muted: '#595959',
};

// `pixels` is RGBA, four bytes per pixel, from a small copy of the cover.
export function songColors(pixels: ArrayLike<number>): SongColors {
  const bins = new Map<number, { count: number; sum: Rgb }>();
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const color: Rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const key =
      ((color[0] >> 4) << 8) | ((color[1] >> 4) << 4) | (color[2] >> 4);
    const bin = bins.get(key) ?? { count: 0, sum: [0, 0, 0] };
    bin.count++;
    color.forEach((value, channel) => (bin.sum[channel] += value));
    bins.set(key, bin);
  }
  if (!bins.size) return neutralSongColors;
  // Merge similar colors, largest first.
  const groups: { count: number; color: Lch }[] = [];
  for (const { count, sum } of [...bins.values()].sort(
    (a, b) => b.count - a.count,
  )) {
    const color = toLch(sum.map((value) => value / count) as Rgb);
    const group = groups.find((item) => distance(item.color, color) < 0.09);
    if (group) group.count += count;
    else groups.push({ count, color });
  }
  // Common and colorful wins.
  const weight = ({ count, color }: { count: number; color: Lch }) =>
    count * (0.35 + Math.min(1, color[1] / 0.1));
  const top = (
    items: typeof groups,
    score: (item: (typeof groups)[0]) => number,
  ) => [...items].sort((a, b) => score(b) - score(a))[0]?.color;
  const main = top(
    groups,
    (item) => weight(item) * (item.color[0] < 0.6 ? 0.3 : 1),
  );
  const deep = top(
    groups.filter((item) => item.color[0] < 0.55),
    weight,
  );
  const [, inkChroma, inkHue] = deep ?? main;
  const background = toRgb([
    Math.min(0.94, Math.max(0.86, main[0])),
    Math.min(main[1], 0.055),
    main[2],
  ]);
  const ink = toRgb([0.25, Math.min(inkChroma, 0.06), inkHue]);
  let muted = ink;
  for (let lightness = 0.5; lightness > 0.25; lightness -= 0.01) {
    const candidate = toRgb([lightness, Math.min(inkChroma, 0.05), inkHue]);
    if (contrast(candidate, background) < 4.6) continue;
    muted = candidate;
    break;
  }
  return {
    background: toHex(background),
    ink: toHex(ink),
    muted: toHex(muted),
  };
}

export function parseSongColors(value: unknown): SongColors | null {
  if (!value || typeof value !== 'object') return null;
  const { background, ink, muted } = value as Record<string, unknown>;
  const isColor = (color: unknown): color is string =>
    typeof color === 'string' && /^#[0-9a-f]{6}$/.test(color);
  if (!isColor(background) || !isColor(ink) || !isColor(muted)) return null;
  const surface = fromHex(background);
  // WCAG AA text contrast, on a light background only.
  return luminance(surface) > 0.4 &&
    contrast(fromHex(ink), surface) >= 4.5 &&
    contrast(fromHex(muted), surface) >= 4.5
    ? { background, ink, muted }
    : null;
}
