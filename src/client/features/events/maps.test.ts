import { expect, it } from 'vitest';
import { mapsLink } from './maps';

const address = ' 418 Grand St, Brooklyn & Co #5B\n';
const query = encodeURIComponent('418 Grand St, Brooklyn & Co #5B');

it('opens Apple Maps on iPhone and on iPads that request desktop sites', () => {
  for (const device of [
    {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
      platform: 'iPhone',
      maxTouchPoints: 5,
    },
    {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      platform: 'MacIntel',
      maxTouchPoints: 5,
    },
  ])
    expect(mapsLink(address, device)).toEqual({
      href: `https://maps.apple.com/?q=${query}`,
      newTab: true,
    });
});

it('hands Android a geo URI for the default maps app', () => {
  expect(
    mapsLink(address, {
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)',
      platform: 'Linux armv8l',
      maxTouchPoints: 5,
    }),
  ).toEqual({ href: `geo:0,0?q=${query}`, newTab: false });
});

it('opens Google Maps in a new tab on desktops, including Macs', () => {
  expect(
    mapsLink(address, {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      platform: 'MacIntel',
      maxTouchPoints: 0,
    }),
  ).toEqual({
    href: `https://www.google.com/maps/search/?api=1&query=${query}`,
    newTab: true,
  });
});
