import { FocusedPhoto } from '../../ui/FocusedPhoto';
import { avatarSrc } from '../../ui/avatar';

export function ProfilePhoto({
  handle,
  avatar,
}: {
  handle: string;
  avatar?: string | null;
}) {
  const src = avatarSrc(handle, avatar);
  return (
    <FocusedPhoto
      key={handle}
      title="Profile photo"
      triggerLabel={`Enlarge ${handle}'s profile photo`}
      triggerClass="profile-photo-button"
      openingZoom={1}
      opensOnTap
      src={avatarSrc(handle, avatar, 'large')}
      alt={`${handle}'s profile photo`}
      width={1600}
      height={1600}
    >
      <img className="avatar" src={src} alt="" width={96} height={96} />
    </FocusedPhoto>
  );
}
