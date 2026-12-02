// A member's avatar URL. With the version the server sends alongside each
// person, the URL names exactly one picture, so the device keeps it for a
// week instead of asking again on every view; a new picture gets a new
// version and URL. Without a version the server checks on every use.
export function avatarSrc(
  handle: string,
  version?: string | null,
  size?: 'large',
) {
  const params = new URLSearchParams();
  if (size) params.set('size', size);
  if (version) params.set('v', version);
  const query = params.toString();
  return `/media/avatar/${encodeURIComponent(handle)}${query ? `?${query}` : ''}`;
}
