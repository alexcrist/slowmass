// Where tapping an event's location goes: the device's own maps app where
// the platform offers a way to reach it, and Google Maps in a new tab
// otherwise. The address is the only thing sent, and only on that tap.
export type MapsDevice = Pick<
  Navigator,
  'userAgent' | 'platform' | 'maxTouchPoints'
>;

export function mapsLink(
  location: string,
  device: MapsDevice,
): { href: string; newTab: boolean } {
  const query = encodeURIComponent(location.trim());
  // Apple's link opens Maps, or the member's chosen default, on iPhone and
  // iPad; iPadOS can identify as a Mac when requesting desktop websites.
  if (
    /iPhone|iPad|iPod/i.test(device.userAgent) ||
    (device.platform === 'MacIntel' && device.maxTouchPoints > 1)
  )
    return { href: `https://maps.apple.com/?q=${query}`, newTab: true };
  // Android hands geo: URIs to the default maps app, or asks which to use.
  if (/Android/i.test(device.userAgent))
    return { href: `geo:0,0?q=${query}`, newTab: false };
  return {
    href: `https://www.google.com/maps/search/?api=1&query=${query}`,
    newTab: true,
  };
}
