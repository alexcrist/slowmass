import { expect, it } from 'vitest';
import { mapsLink } from './maps';

const address = ' 418 Grand St, Brooklyn & Co #5B\n';
const query = encodeURIComponent('418 Grand St, Brooklyn & Co #5B');

it('encodes the address as a single Google Maps search query', () => {
  expect(mapsLink(address)).toBe(
    `https://www.google.com/maps/search/?api=1&query=${query}`,
  );
});
