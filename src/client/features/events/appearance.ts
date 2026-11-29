import type { FontPairing, Theme } from '../../../shared/event-appearance';

// A soft elliptical glow behind the page, positioned in viewport percentages.
// Glows drift on their own slow, unsynchronized loops so the backdrop never
// repeats visibly; size is in vmax so phones and desktops look alike.
export type Glow = {
  color: string;
  x: number;
  y: number;
  size: number;
  // Width over height; uneven ellipses read as organic shapes.
  stretch: number;
};

type Palette = {
  name: string;
  scheme: 'light' | 'dark';
  // The backdrop: a vertical gradient through these stops, glows over it,
  // scattered stars or glints, and film grain.
  canvas: readonly string[];
  glows: readonly Glow[];
  stars: { count: number; color: string } | null;
  grain: number;
  // Solid page color for dialogs, menus and the browser chrome fallback.
  paper: string;
  // Translucent cards that hold the event's details over the backdrop.
  card: string;
  cardLine: string;
  // Navigation bar fill: deep on every palette, so the bars recede behind
  // content, with its own light text and icon color.
  nav: string;
  navInk: string;
  // Replace neutral input surfaces, dividers and control outlines with tones
  // from the palette; outlines stay stronger than structural separators.
  surface: string;
  ink: string;
  muted: string;
  line: string;
  controlLine: string;
  hover: string;
  detail: string;
  brand: string;
  brandHover: string;
  onBrand: string;
  danger: string;
  onDanger: string;
  viewerInk: string;
  overlay: string;
  imageOverlay: string;
};

export const palettes: Record<Theme, Palette> = {
  original: {
    name: 'Original',
    scheme: 'light',
    // The white app with slowmass accents: a faint Douglas Fir mist, a deep
    // fir navigation bar, and Douglas Fir headings, icons and wordmark.
    canvas: ['#ffffff', '#ffffff'],
    glows: [
      { color: 'rgb(180 211 191 / 55%)', x: 4, y: 6, size: 46, stretch: 1.4 },
      { color: 'rgb(214 232 220 / 70%)', x: 96, y: 88, size: 52, stretch: 0.8 },
    ],
    stars: null,
    grain: 0,
    paper: '#ffffff',
    card: 'rgb(255 255 255 / 86%)',
    cardLine: '#e2e9e4',
    nav: '#16362a',
    navInk: '#ffffff',
    surface: '#ffffff',
    ink: '#171717',
    muted: '#666666',
    line: '#e2e9e4',
    controlLine: '#d4d4d4',
    hover: '#f0f5f2',
    detail: '#214c3b',
    brand: '#214c3b',
    brandHover: '#193e30',
    onBrand: '#ffffff',
    danger: '#a42b25',
    onDanger: '#ffffff',
    viewerInk: '#ffffff',
    overlay: 'rgb(0 0 0 / 45%)',
    imageOverlay: 'rgb(0 0 0 / 85%)',
  },
  disco: {
    name: 'Disco',
    scheme: 'dark',
    canvas: ['#2a0b4a', '#1b0833', '#12061f'],
    glows: [
      { color: 'rgb(255 79 184 / 70%)', x: 8, y: 6, size: 78, stretch: 1.3 },
      { color: 'rgb(123 92 255 / 65%)', x: 94, y: 34, size: 70, stretch: 0.75 },
      { color: 'rgb(255 138 61 / 50%)', x: 12, y: 80, size: 64, stretch: 1.15 },
      { color: 'rgb(193 60 255 / 45%)', x: 82, y: 96, size: 58, stretch: 0.9 },
    ],
    stars: { count: 54, color: '#ffffff' },
    grain: 0.16,
    paper: '#22093b',
    card: 'rgb(255 255 255 / 9%)',
    cardLine: 'rgb(255 255 255 / 18%)',
    nav: '#160628',
    navInk: '#f6ecff',
    surface: '#2e1150',
    ink: '#fff7fc',
    muted: '#e3c9ec',
    line: '#4a2766',
    controlLine: '#a98bc2',
    hover: '#3a1a5a',
    detail: '#ffc2ea',
    brand: '#ffb3e3',
    brandHover: '#ffd1ef',
    onBrand: '#2a0b4a',
    danger: '#ffb4bc',
    onDanger: '#3b1520',
    viewerInk: '#ffb3e3',
    overlay: 'rgb(10 2 20 / 70%)',
    imageOverlay: 'rgb(10 2 20 / 96%)',
  },
  pool: {
    name: 'Pool party',
    scheme: 'light',
    canvas: ['#e8faff', '#c6eeff', '#b1e3fb'],
    glows: [
      { color: 'rgb(127 231 255 / 75%)', x: 6, y: 4, size: 70, stretch: 1.25 },
      { color: 'rgb(58 168 255 / 45%)', x: 96, y: 28, size: 62, stretch: 0.8 },
      { color: 'rgb(166 255 240 / 70%)', x: 18, y: 72, size: 60, stretch: 1.4 },
      { color: 'rgb(255 255 255 / 80%)', x: 84, y: 86, size: 54, stretch: 1 },
    ],
    // Sun glinting on water.
    stars: { count: 26, color: '#ffffff' },
    grain: 0.1,
    paper: '#effaff',
    card: 'rgb(255 255 255 / 58%)',
    cardLine: 'rgb(255 255 255 / 85%)',
    nav: '#06283a',
    navInk: '#e6f7ff',
    surface: '#ffffff',
    ink: '#06364a',
    muted: '#285a70',
    line: '#9fd3ea',
    controlLine: '#4d8aa6',
    hover: '#d4f1fc',
    detail: '#0a5a85',
    brand: '#0a5a85',
    brandHover: '#08476a',
    onBrand: '#ffffff',
    danger: '#a12a40',
    onDanger: '#ffffff',
    viewerInk: '#bfeaff',
    overlay: 'rgb(6 40 58 / 55%)',
    imageOverlay: 'rgb(6 40 58 / 96%)',
  },
  'golden-hour': {
    name: 'Golden hour',
    scheme: 'light',
    canvas: ['#ffe6bf', '#ffd1b5', '#fbc4d2'],
    glows: [
      { color: 'rgb(255 179 71 / 75%)', x: 86, y: 8, size: 66, stretch: 1 },
      { color: 'rgb(255 122 138 / 45%)', x: 4, y: 44, size: 68, stretch: 1.35 },
      {
        color: 'rgb(255 213 107 / 65%)',
        x: 30,
        y: 94,
        size: 60,
        stretch: 0.85,
      },
      { color: 'rgb(240 138 208 / 45%)', x: 96, y: 74, size: 56, stretch: 1.2 },
    ],
    stars: null,
    grain: 0.14,
    paper: '#fff3e8',
    card: 'rgb(255 250 244 / 60%)',
    cardLine: 'rgb(255 255 255 / 80%)',
    nav: '#3a0f2a',
    navInk: '#ffeedd',
    surface: '#fffaf4',
    ink: '#3d1230',
    muted: '#6a3150',
    line: '#efb7a3',
    controlLine: '#a85e6e',
    hover: '#ffe0cd',
    detail: '#9c2449',
    brand: '#9c2449',
    brandHover: '#80193b',
    onBrand: '#ffffff',
    danger: '#8f2f1f',
    onDanger: '#ffffff',
    viewerInk: '#ffd9c4',
    overlay: 'rgb(58 15 42 / 55%)',
    imageOverlay: 'rgb(58 15 42 / 96%)',
  },
  starlight: {
    name: 'Starlight',
    scheme: 'dark',
    canvas: ['#050826', '#0b1240', '#1b2770'],
    glows: [
      { color: 'rgb(61 79 214 / 45%)', x: 14, y: 18, size: 64, stretch: 1.5 },
      { color: 'rgb(122 61 214 / 35%)', x: 88, y: 58, size: 60, stretch: 0.8 },
      { color: 'rgb(26 143 181 / 35%)', x: 40, y: 98, size: 70, stretch: 1.6 },
    ],
    stars: { count: 110, color: '#ffffff' },
    grain: 0.1,
    paper: '#0b1240',
    card: 'rgb(255 255 255 / 7%)',
    cardLine: 'rgb(255 255 255 / 15%)',
    nav: '#050826',
    navInk: '#eef1ff',
    surface: '#121a52',
    ink: '#eef1ff',
    muted: '#bcc5f2',
    line: '#262f6e',
    controlLine: '#7c88d8',
    hover: '#18205c',
    detail: '#c9d3ff',
    brand: '#c9d3ff',
    brandHover: '#e3e8ff',
    onBrand: '#0b1240',
    danger: '#ffb4bc',
    onDanger: '#3b1520',
    viewerInk: '#c9d3ff',
    overlay: 'rgb(3 5 24 / 70%)',
    imageOverlay: 'rgb(3 5 24 / 96%)',
  },
};

// Scattered stars: positions come from a small seeded generator, so they
// look random but stay put between renders and visits. Most are dots; a few
// larger ones get four points. Each twinkles on its own period and offset.
export type Star = {
  x: number;
  y: number;
  r: number;
  opacity: number;
  sparkle: boolean;
  duration: number;
  delay: number;
};
export function scatterStars(count: number, seed: number): Star[] {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: count }, () => {
    // Squaring skews toward small, dim stars, as in a real sky.
    const size = random() ** 2;
    return {
      x: Math.round(random() * 1000) / 10,
      y: Math.round(random() * 1000) / 10,
      r: Math.round((0.5 + size * 1.7) * 100) / 100,
      opacity: Math.round((0.35 + random() * 0.65) * 100) / 100,
      sparkle: size > 0.72,
      duration: Math.round(30 + random() * 50) / 10,
      delay: -Math.round(random() * 80) / 10,
    };
  });
}

const sourceSans = "'Source Sans 3', system-ui, sans-serif";
export const pairings: Record<
  FontPairing,
  {
    name: string;
    heading: string;
    headingWeight: number;
  }
> = {
  original: {
    name: 'Original',
    heading: sourceSans,
    headingWeight: 600,
  },
  handwritten: {
    name: 'Handwritten',
    heading: "'Caveat', cursive",
    headingWeight: 700,
  },
  classic: {
    name: 'Classic',
    heading: "'Fraunces', Georgia, serif",
    headingWeight: 700,
  },
  'bungee-shade': {
    name: 'Bungee Shade',
    heading: "'Bungee Shade', sans-serif",
    headingWeight: 400,
  },
  monoton: {
    name: 'Monoton',
    heading: "'Monoton', sans-serif",
    headingWeight: 400,
  },
  'fascinate-inline': {
    name: 'Fascinate Inline',
    heading: "'Fascinate Inline', sans-serif",
    headingWeight: 400,
  },
  'rubik-wet-paint': {
    name: 'Rubik Wet Paint',
    heading: "'Rubik Wet Paint', sans-serif",
    headingWeight: 400,
  },
};
