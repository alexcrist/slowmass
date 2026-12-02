import type { ReactNode } from 'react';
import { profileHref } from './index';
import { avatarSrc } from '../ui/avatar';
export function PersonLink({
  handle,
  avatar,
  children,
}: {
  handle: string;
  // The avatar version from the same response.
  avatar?: string | null;
  children?: ReactNode;
}) {
  return (
    <a className="person-link" href={profileHref(handle)}>
      <img
        src={avatarSrc(handle, avatar)}
        width={36}
        height={36}
        loading="lazy"
        decoding="async"
        alt=""
      />
      <strong>{handle}</strong>
      {children}
    </a>
  );
}
