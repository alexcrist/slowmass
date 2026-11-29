import { useId, useMemo, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { EventAppearance, Theme } from '../../../shared/event-appearance';
import { palettes, scatterStars } from './appearance';
import { useEventAppearance } from './useEventAppearance';

// Each theme's stars land in their own places; the seed is fixed so they
// never jump between renders, visits or devices.
const starSeeds: Record<Theme, number> = {
  original: 1,
  disco: 7151,
  pool: 4093,
  'golden-hour': 2027,
  starlight: 9311,
};

// A four-pointed glint for the brightest stars, centered on the origin.
const sparklePath =
  'M0 -1L0.22 -0.22L1 0L0.22 0.22L0 1L-0.22 0.22L-1 0L-0.22 -0.22Z';

// The theme's backdrop, painted once behind the whole app: a gradient, soft
// glows drifting on their own slow loops, scattered stars and film grain.
// It is decorative, ignores pointer input and stays still with reduced motion.
export function EventBackdrop({ theme }: { theme: Theme }) {
  const palette = palettes[theme];
  const grainId = useId();
  const stars = useMemo(
    () =>
      palette.stars ? scatterStars(palette.stars.count, starSeeds[theme]) : [],
    [palette.stars, theme],
  );
  if (typeof document === 'undefined' || !document.body) return null;
  return createPortal(
    <div className="event-backdrop" aria-hidden="true" data-theme={theme}>
      <div
        className="event-backdrop-canvas"
        style={{
          background: `linear-gradient(180deg, ${palette.canvas.join(', ')})`,
        }}
      />
      {palette.glows.map((glow, index) => (
        <span
          key={index}
          className="event-glow"
          style={
            {
              '--glow': glow.color,
              left: `${glow.x}%`,
              top: `${glow.y}%`,
              width: `${glow.size * glow.stretch}vmax`,
              height: `${glow.size}vmax`,
              // Unequal, coprime-ish periods keep the glows out of step.
              animationName: `event-drift-${index % 4}`,
              animationDuration: `${41 + index * 13}s`,
              animationDelay: `-${7 + index * 11}s`,
            } as CSSProperties
          }
        />
      ))}
      {palette.stars && (
        <svg className="event-stars" width="100%" height="100%">
          {stars.map((star, index) =>
            star.sparkle ? (
              <svg
                key={index}
                x={`${star.x}%`}
                y={`${star.y}%`}
                overflow="visible"
              >
                <path
                  className="event-star"
                  d={sparklePath}
                  transform={`scale(${star.r * 3.2})`}
                  fill={palette.stars?.color}
                  style={{
                    opacity: star.opacity,
                    animationDuration: `${star.duration}s`,
                    animationDelay: `${star.delay}s`,
                  }}
                />
              </svg>
            ) : (
              <circle
                key={index}
                className="event-star"
                cx={`${star.x}%`}
                cy={`${star.y}%`}
                r={star.r}
                fill={palette.stars?.color}
                style={{
                  opacity: star.opacity,
                  animationDuration: `${star.duration}s`,
                  animationDelay: `${star.delay}s`,
                }}
              />
            ),
          )}
        </svg>
      )}
      {palette.grain > 0 && (
        <svg
          className="event-grain"
          width="100%"
          height="100%"
          style={{ opacity: palette.grain }}
        >
          <filter id={grainId}>
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.8"
              numOctaves={3}
              stitchTiles="stitch"
            />
            <feColorMatrix type="saturate" values="0" />
          </filter>
          <rect width="100%" height="100%" filter={`url(#${grainId})`} />
        </svg>
      )}
    </div>,
    document.body,
  );
}

// Themes the whole app while an event, its editor or its preview is mounted.
export function EventTheme({ appearance }: { appearance?: EventAppearance }) {
  useEventAppearance(appearance);
  return appearance ? <EventBackdrop theme={appearance.theme} /> : null;
}
