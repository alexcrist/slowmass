// An avatar URL carries a version so a device can keep the image: a new
// picture gets a new URL, which no device has cached. The version is a slice
// of the avatar's random storage key ('avatars/<uuid>.webp'), unique per
// upload, so it changes on every replacement and never repeats when a
// released username is reused. It is not the key and grants nothing; every
// request is still authorized.

// Characters 9–20 of the key: the first 12 characters of its UUID.
export function avatarVersionOf(objectKey: string) {
  return objectKey.slice(8, 20);
}

// A SQL expression for the version of `userColumn`'s avatar, or NULL.
export function avatarVersionColumn(userColumn: string) {
  return `(SELECT substr(av.object_key,9,12) FROM avatar av WHERE av.user_id=${userColumn})`;
}
