import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApiResource } from '../../api/useApiResource';
import { ScreenBoundary } from '../../ui/ScreenBoundary';
import { ViewerProvider } from '../../ui/Viewer';
import {
  currentRoute,
  eventHref,
  profileHref,
  useRoute,
} from '../../navigation';
import { prefetchRoute, watchLinkPresses } from './prefetch';
import { BackControl } from '../../navigation/BackControl';
import { PageHistoryProvider } from '../../navigation/PageHistory';
import { DeleteAccount } from '../account';
import {
  NotificationSettings,
  Notifications,
  UnreadActivityProvider,
  useNotificationCount,
} from '../notifications';
import { Compose, PostDetail, PostList } from '../posts';
import { InstallApp, InstallProvider } from '../install';
import { InviteLinkDialog } from '../invite-links';
import { BugReportForm } from '../bug-reports';
import { ProfileForm, type Profile } from './ProfileForm';
import { ProfileEditor } from './ProfileEditor';
import { ProfilePage } from './ProfilePage';
import { ProfileSetup } from './ProfileSetup';
import { Discover, DiscoverHistoryProvider } from './Discover';
import { CommentHistoryProvider } from '../interactions';
import { Connections, type Kind } from './Connections';
import { HeaderActions, MemberNavigation } from './MemberNavigation';
import { EditEvent, EventForm, EventRoute, EventsPage } from '../events';
import { DeviceSetupItem, useDeviceSetup } from '../device-setup';
import { SettingsRowIcon } from '../../ui/SettingsRowIcon';

const titles: Record<string, string> = {
  feed: 'Feed',
  people: 'Find people',
  compose: 'New post',
  notifications: 'Activity',
  events: 'Events',
  'new-event': 'New event',
  event: 'Event',
  photo: 'Add a profile photo',
  profile: 'Profile',
  post: 'Post',
  settings: 'Settings',
  edit: 'Edit profile',
  following: 'Following',
  followers: 'Followers',
  blocked: 'Blocked accounts',
  'notification-settings': 'Notifications',
  'report-bug': 'Report a bug',
};
type DeviceSetupState = { pending: boolean; pushSubscribed: boolean };
const noDeviceSetup: DeviceSetupState = {
  pending: false,
  pushSubscribed: false,
};
type MemberProps = {
  initialProfile: Profile | null;
  deviceSetup?: DeviceSetupState;
  headerSlot?: HTMLElement | null;
  navigationSlot?: HTMLElement | null;
  onSignOut: () => void;
  signingOut: boolean;
};
export function MemberApp(props: MemberProps) {
  return (
    <InstallProvider>
      <MemberPages {...props} />
    </InstallProvider>
  );
}
function MemberPages({
  initialProfile,
  deviceSetup: initialDeviceSetup = noDeviceSetup,
  headerSlot = null,
  navigationSlot = null,
  onSignOut,
  signingOut,
}: MemberProps) {
  const { route, backRoute, eventRoute, navigate } = useRoute();
  const [page, handle, profileTab] = route.split('/');
  const pageKey =
    page === 'profile' ? route.split('/').slice(0, 2).join('/') : route;
  const [profile, setProfile] = useState(initialProfile);
  const [avatarVersion, setAvatarVersion] = useState(0);
  const ready = Boolean(profile?.hasAvatar);
  // Members without a photo can browse people but must finish setup to follow.
  const eventOnly = Boolean(profile && !ready);
  const needsPhoto =
    eventOnly &&
    ([
      'feed',
      'compose',
      'post',
      'following',
      'followers',
      'blocked',
      'new-event',
      'photo',
    ].includes(page) ||
      (page === 'profile' &&
        (!handle || handle === profile?.handle || profileTab === 'join')));
  const active = ready || eventOnly;
  const joining = !profile && page === 'event' && Boolean(handle);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasReady = useRef(ready);
  useEffect(() => {
    if (ready && !wasReady.current) heading.current?.focus();
    wasReady.current = ready;
  }, [ready]);
  const notifications = useNotificationCount(active);
  const deviceSetup = useDeviceSetup(initialDeviceSetup, ready);
  // Start a destination's reads when a finger lands on its link.
  const ownHandle = profile?.handle ?? '';
  useEffect(
    () =>
      ready
        ? watchLinkPresses(currentRoute, (route) =>
            prefetchRoute(route, ownHandle),
          )
        : undefined,
    [ready, ownHandle],
  );
  // The device-setup row counts once per step until seen on this device.
  const unreadCount =
    notifications.count === null
      ? null
      : notifications.count + (deviceSetup.unseen ? 1 : 0);
  const profileRoute = profile ? profileHref(profile.handle) : '#profile';
  function backLink() {
    const toList = (route: string) => ({
      href: `#${route}`,
      label: `Back to ${(titles[route.split('/')[0]] || 'Feed').toLowerCase()}`,
    });
    // Editors (events, Edit profile, New post) have no back control: they
    // end with Cancel, and Events is always in the navigation.
    if (eventOnly) {
      if (needsPhoto) return null;
      if (['edit', 'notification-settings', 'report-bug'].includes(page))
        return { href: '#settings', label: 'Back to settings' };
      if (page === 'profile') return toList(backRoute);
      return null;
    }
    if (page === 'settings' || page === 'following' || page === 'followers')
      return { href: profileRoute, label: 'Back to profile' };
    if (['blocked', 'notification-settings', 'report-bug'].includes(page))
      return { href: '#settings', label: 'Back to settings' };
    if (
      page === 'post' ||
      (page === 'profile' && handle && handle !== profile?.handle)
    )
      return toList(backRoute);
    return null;
  }
  const back = backLink();
  function saved(value: Profile) {
    const created = profile === null;
    setProfile(value);
    // A new member's name keeps them on the event that brought them here;
    // anyone else chooses a username and adds a profile photo next.
    if (created) {
      if (page !== 'event') location.hash = '#photo';
    } else location.hash = eventOnly ? '#settings' : profileHref(value.handle);
  }
  function photoSaved() {
    setProfile((current) => (current ? { ...current, hasAvatar: 1 } : current));
    setAvatarVersion((version) => version + 1);
  }
  function setupFinished(value: Profile) {
    const ownDestination =
      page === 'profile' && (!handle || handle === profile?.handle);
    setProfile(value);
    setAvatarVersion((version) => version + 1);
    // Preserve the requested destination, including an own-profile rename.
    if (ownDestination) navigate(profileHref(value.handle, profileTab));
    else if (page === 'profile' && profileTab === 'join')
      navigate(profileHref(handle));
    else if (page === 'photo') navigate('#feed');
  }
  function eventPage() {
    return handle ? (
      <EventRoute param={handle} linkProfiles />
    ) : (
      <p>Event not found.</p>
    );
  }
  function eventOnlyScreen() {
    if (needsPhoto && profile)
      return (
        <ProfileSetup
          profile={profile}
          eventRoute={eventRoute}
          startImmediately={page === 'photo'}
          onFinish={setupFinished}
          onSignOut={onSignOut}
          signingOut={signingOut}
        />
      );
    switch (page) {
      case 'people':
        return <Discover />;
      case 'profile':
        return (
          <ProfilePage
            handle={handle}
            tab={profileTab}
            onJoin={() => navigate(`${profileHref(handle)}/join`)}
          />
        );
      case 'events':
        return (
          <EventsPage
            when={handle === 'past' ? 'past' : 'upcoming'}
            canCreate={false}
          />
        );
      case 'event':
        return eventPage();
      case 'notifications':
        return (
          <Notifications
            onChange={notifications.refresh}
            count={notifications.count}
          />
        );
      case 'edit':
        return <ProfileForm profile={profile} onSave={saved} />;
      case 'notification-settings':
        return <NotificationSettings />;
      case 'report-bug':
        return <BugReportForm />;
      case 'settings':
        return (
          <>
            <div className="settings-links">
              <a className="settings-row" href="#photo">
                <SettingsRowIcon name="photo" />
                Set up profile
              </a>
              <a className="settings-row" href="#edit">
                <SettingsRowIcon name="profile" />
                Edit name
              </a>
              <a className="settings-row" href="#notification-settings">
                <SettingsRowIcon name="notifications" />
                Notifications
              </a>
              <InstallApp />
              <ReportBugRow />
              <SignOutRow signingOut={signingOut} onSignOut={onSignOut} />
              <DeleteAccountRow />
            </div>
          </>
        );
      default:
        return (
          <>
            <p>Page not found.</p>
            <a href="#events">Return to events</a>
          </>
        );
    }
  }
  function screen() {
    if (eventOnly) return eventOnlyScreen();
    if (!profile)
      // Someone joining through an event names themselves on its preview.
      return joining && handle ? (
        <EventRoute
          param={handle}
          linkProfiles
          join={
            <ProfileForm
              profile={null}
              onSave={saved}

              onSignOut={onSignOut}
              signingOut={signingOut}
            />
          }
        />
      ) : (
        <>
          <p className="onboarding-intro">
            Next, you’ll choose a username and add a profile photo.
          </p>
          <ProfileForm
            profile={null}
            onSave={saved}

            onSignOut={onSignOut}
            signingOut={signingOut}
          />
        </>
      );
    switch (page) {
      case 'feed':
        return <PostList />;
      case 'post':
        return handle ? <PostDetail id={handle} /> : <p>Post not found.</p>;
      case 'people':
        return <Discover />;
      case 'profile':
        return (
          <ProfilePage handle={handle || profile.handle} tab={profileTab} />
        );
      case 'compose':
        return (
          <Compose
            handle={profile.handle}
            onPublished={() => {
              location.hash = profileRoute;
            }}
            onCancel={() => {
              location.hash = profileRoute;
            }}
          />
        );
      case 'events':
        return (
          <EventsPage
            when={handle === 'past' ? 'past' : 'upcoming'}
            canCreate
          />
        );
      case 'new-event':
        return (
          <EventForm
            hosts={[
              {
                handle: profile.handle,
                displayName: profile.displayName,
                hasAvatar: Boolean(profile.hasAvatar),
                isCreator: true,
                isViewer: true,
              },
            ]}
            onSaved={(id) => {
              location.hash = eventHref(id);
            }}
            onCancel={() => {
              location.hash = '#events';
            }}
          />
        );
      case 'event':
        return handle && profileTab === 'edit' ? (
          <EditEvent
            id={handle}
            onSaved={(id) => {
              location.hash = eventHref(id);
            }}
            onCancel={() => {
              location.hash = eventHref(handle);
            }}
          />
        ) : (
          eventPage()
        );
      case 'notifications':
        return (
          <Notifications
            onChange={notifications.refresh}
            count={notifications.count}
            leading={<DeviceSetupItem setup={deviceSetup} />}
          />
        );
      case 'edit':
        return (
          <ProfileEditor
            profile={profile}
            onSaved={saved}
            onPhotoSaved={photoSaved}
            onCancel={() => {
              location.hash = '#settings';
            }}
          />
        );
      case 'following':
      case 'followers':
      case 'blocked':
        return <Connections kind={page as Kind} />;
      case 'notification-settings':
        return <NotificationSettings />;
      case 'report-bug':
        return <BugReportForm />;
      case 'settings':
        return (
          <>
            <div className="settings-links">
              <a className="settings-row" href="#edit">
                <SettingsRowIcon name="profile" />
                Edit profile
              </a>
              <InviteSettingsRow disabled={signingOut} />
              <a className="settings-row" href="#notification-settings">
                <SettingsRowIcon name="notifications" />
                Notifications
              </a>
              <InstallApp />
              <BlockedAccountsRow />
              <ReportBugRow />
              <SignOutRow signingOut={signingOut} onSignOut={onSignOut} />
              <DeleteAccountRow />
            </div>
          </>
        );
      default:
        return (
          <>
            <p>Page not found.</p>
            <a href="#feed">Return to feed</a>
          </>
        );
    }
  }
  const navigation = profile && (
    <MemberNavigation
      page={page}
      profile={profile}
      avatarVersion={avatarVersion}
      eventOnly={eventOnly}
      unreadCount={unreadCount}
    />
  );
  return (
    <>
      {active &&
        headerSlot &&
        createPortal(
          <HeaderActions
            page={page}
            unreadCount={unreadCount}
            eventOnly={eventOnly}
          />,
          headerSlot,
        )}
      {/* Welcome's slot puts the phone bar below the page scroller. */}
      {active &&
        profile &&
        (navigationSlot
          ? createPortal(navigation, navigationSlot)
          : navigation)}
      <UnreadActivityProvider
        unread={notifications.unread}
        onChange={notifications.refresh}
      >
        <PageHistoryProvider>
          <DiscoverHistoryProvider>
            <CommentHistoryProvider>
              <section
                key={active ? pageKey : 'onboarding'}
                data-page={active ? page : 'onboarding'}
                className={`member-content ${joining ? 'event-join' : !active || needsPhoto ? 'onboarding' : ['feed', 'profile', 'post', 'event', 'new-event'].includes(page) || (!eventOnly && ['compose', 'edit'].includes(page)) ? 'photo-screen' : ''}${eventOnly ? ' event-only' : ''}`}
                aria-labelledby={joining ? undefined : 'screen-title'}
              >
                {active && back && <BackControl {...back} />}
                {/* The event's title heads the join screen. */}
                {!needsPhoto && !joining && (
                  <h1
                    id="screen-title"
                    ref={heading}
                    tabIndex={-1}
                    className={active ? 'visually-hidden' : undefined}
                  >
                    {profile === null
                      ? 'What’s your name?'
                      : eventOnly && page === 'edit'
                        ? 'Edit name'
                        : titles[page] || 'slowmass'}
                  </h1>
                )}
                <ViewerProvider
                  value={
                    profile && {
                      displayName: profile.displayName,
                      avatar: profile.hasAvatar
                        ? `/media/avatar/${encodeURIComponent(profile.handle)}?v=${avatarVersion}`
                        : null,
                    }
                  }
                >
                  <ScreenBoundary>{screen()}</ScreenBoundary>
                </ViewerProvider>
              </section>
            </CommentHistoryProvider>
          </DiscoverHistoryProvider>
        </PageHistoryProvider>
      </UnreadActivityProvider>
    </>
  );
}

function SignOutRow({
  signingOut,
  onSignOut,
}: {
  signingOut: boolean;
  onSignOut: () => void;
}) {
  return (
    <button
      type="button"
      className="settings-row"
      onClick={onSignOut}
      disabled={signingOut}
    >
      <SettingsRowIcon name="signOut" />
      {signingOut ? 'Signing out…' : 'Sign out'}
    </button>
  );
}

function DeleteAccountRow() {
  return (
    <details className="settings-disclosure">
      <summary className="settings-row settings-danger">
        <SettingsRowIcon name="delete" />
        Delete account
      </summary>
      <div className="settings-details">
        <DeleteAccount />
      </div>
    </details>
  );
}

function InviteSettingsRow({ disabled }: { disabled: boolean }) {
  const [inviting, setInviting] = useState(false);
  return (
    <>
      <button
        type="button"
        className="settings-row"
        aria-haspopup="dialog"
        onClick={() => setInviting(true)}
        disabled={disabled}
      >
        <SettingsRowIcon name="invite" />
        Invite to slowmass
      </button>
      {inviting && <InviteLinkDialog onClose={() => setInviting(false)} />}
    </>
  );
}

function ReportBugRow() {
  return (
    <a className="settings-row" href="#report-bug">
      <SettingsRowIcon name="bug" />
      Report a bug
    </a>
  );
}

function BlockedAccountsRow() {
  const { data, error } = useApiResource<{ items: { handle: string }[] }>(
    '/api/people/connections?kind=blocked&after=',
  );
  // A failed check must not prevent members from managing existing blocks.
  if (!error && !data?.items.length) return null;
  return (
    <a className="settings-row" href="#blocked">
      <SettingsRowIcon name="blocked" />
      Blocked accounts
    </a>
  );
}
