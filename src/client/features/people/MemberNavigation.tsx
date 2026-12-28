import { profileHref } from '../../navigation';
import { refreshFeed } from '../install';
import { NewEventLink } from '../events';
import { AvatarRing, NavIcon, useSelectionMotion } from './NavIcon';
import type { Profile } from './ProfileForm';

const destinations = [
  { page: 'feed', label: 'Feed' },
  { page: 'people', label: 'Find' },
  { page: 'compose', label: 'New post' },
  { page: 'events', label: 'Events' },
  // Phones reach Activity from the header; the desktop sidebar keeps it.
  { page: 'notifications', label: 'Activity' },
  { page: 'profile', label: 'Profile' },
] as const;

export function MemberNavigation({
  page,
  profile,
  avatarVersion,
  eventOnly = false,
  unreadCount,
}: {
  page: string;
  profile: Profile;
  avatarVersion: number;
  eventOnly?: boolean;
  unreadCount: number | null;
}) {
  const animate = useSelectionMotion(page);
  const reselectFeed =
    page === 'feed' && !eventOnly
      ? (event: React.MouseEvent<HTMLAnchorElement>) => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          )
            return;
          event.preventDefault();
          refreshFeed();
        }
      : undefined;
  return (
    <nav className="app-navigation" aria-label="Main navigation">
      <a
        className="site-name nav-brand"
        href="#feed"
        onClick={reselectFeed}
        aria-label="slowmass home"
      >
        <span className="nav-logo" aria-hidden="true">
          <span>s</span>
          <span className="nav-logo-tail">
            <span className="nav-monogram">m</span>
            <span className="nav-wordmark">lowmass</span>
          </span>
        </span>
      </a>
      <div className="primary-nav">
        {destinations.map((item) => {
          const needsSetup =
            eventOnly &&
            !['people', 'events', 'notifications'].includes(item.page);
          const href =
            item.page === 'profile'
              ? profileHref(profile.handle)
              : `#${item.page}`;
          const unread = item.page === 'notifications' ? unreadCount : null;
          const selected = page === item.page;
          const unreadDescription = unread
            ? `${unread >= 100 ? 'More than 99' : unread} unread ${unread === 1 ? 'notification' : 'notifications'}.`
            : '';
          return (
            <a
              className={
                item.page === 'notifications'
                  ? 'nav-link nav-link-desktop'
                  : 'nav-link'
              }
              key={item.page}
              href={href}
              onClick={item.page === 'feed' ? reselectFeed : undefined}
              aria-label={item.label}
              aria-description={
                [
                  unreadDescription,
                  needsSetup
                    ? 'Set up your username and profile photo to use this feature.'
                    : '',
                ]
                  .filter(Boolean)
                  .join(' ') || undefined
              }
              aria-current={selected ? 'page' : undefined}
            >
              <span className="nav-icon">
                {item.page === 'profile' && !eventOnly ? (
                  <>
                    <img
                      className="nav-avatar"
                      src={`/media/avatar/${encodeURIComponent(profile.handle)}?v=${avatarVersion}`}
                      width={24}
                      height={24}
                      alt=""
                    />
                    {selected && <AvatarRing animate={animate} />}
                  </>
                ) : (
                  <>
                    <NavIcon
                      glyph={item.page}
                      selected={selected}
                      animate={animate}
                    />
                    {Boolean(unread) && (
                      <span className="nav-badge" aria-hidden="true">
                        {unread! >= 100 ? '99+' : unread}
                      </span>
                    )}
                  </>
                )}
              </span>
              <span className="nav-label" aria-hidden="true">
                {item.label}
              </span>
            </a>
          );
        })}
      </div>
      <div className="sidebar-footer">
        <a
          className="nav-link"
          href="#settings"
          aria-label="Settings"
          aria-current={page === 'settings' ? 'page' : undefined}
        >
          <span className="nav-icon">
            <NavIcon
              glyph="settings"
              selected={page === 'settings'}
              animate={animate}
            />
          </span>
          <span className="nav-label" aria-hidden="true">
            Settings
          </span>
        </a>
      </div>
    </nav>
  );
}

// Phone header: Activity, plus Settings for members without a profile page.
// On Events, members who can host get New event in Activity's place.
export function HeaderActions({
  page,
  unreadCount,
  eventOnly,
  newEvent = false,
}: {
  page: string;
  unreadCount: number | null;
  eventOnly: boolean;
  newEvent?: boolean;
}) {
  const unread = unreadCount ?? 0;
  const animate = useSelectionMotion(page);
  if (newEvent)
    return (
      <nav className="header-actions" aria-label="Account">
        <NewEventLink />
      </nav>
    );
  return (
    <nav className="header-actions" aria-label="Account">
      <a
        className="header-action"
        href="#notifications"
        aria-label="Activity"
        aria-description={
          unread
            ? `${unread >= 100 ? 'More than 99' : unread} unread ${unread === 1 ? 'notification' : 'notifications'}.`
            : undefined
        }
        aria-current={page === 'notifications' ? 'page' : undefined}
      >
        <span className="nav-icon">
          <NavIcon
            glyph="notifications"
            selected={page === 'notifications'}
            animate={animate}
          />
          {unread > 0 && (
            <span className="nav-badge" aria-hidden="true">
              {unread >= 100 ? '99+' : unread}
            </span>
          )}
        </span>
      </a>
      {eventOnly && (
        <a
          className="header-action"
          href="#settings"
          aria-label="Settings"
          aria-current={page === 'settings' ? 'page' : undefined}
        >
          <NavIcon
            glyph="settings"
            selected={page === 'settings'}
            animate={animate}
          />
        </a>
      )}
    </nav>
  );
}
