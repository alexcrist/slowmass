import type { EventAppearance } from '../../../shared/event-appearance';

export type Answer = 'going' | 'maybe' | 'declined';
export const answers: { value: Answer; label: string }[] = [
  { value: 'going', label: 'Going' },
  { value: 'maybe', label: 'Maybe' },
  { value: 'declined', label: 'Can’t go' },
];
// Decoration chosen by the owner; hidden from assistive technology.
export const answerEmoji: Record<Answer, string> = {
  going: '🪩',
  maybe: '🎲',
  declined: '🫠',
};
// `avatar` is the avatar version for a cacheable avatar URL.
export type HostMember = {
  id: string;
  handle: string;
  displayName: string;
  hasAvatar: true;
  avatar?: string | null;
};
export type Host = {
  handle: string;
  displayName: string;
  hasAvatar: boolean;
  avatar?: string | null;
  // The creator always hosts; other hosts can be removed or leave.
  isCreator: boolean;
  isViewer: boolean;
};
export type EventDetails = {
  appearance: EventAppearance;
  id: string;
  title: string;
  description: string;
  location: string;
  startsAt: number;
  endsAt: number | null;
  timeZone: string;
  width: number;
  height: number;
  cancelled: boolean;
  over: boolean;
  photoUrl: string;
  thumbnailUrl: string;
};
export type EventView = EventDetails & {
  hosts: Host[];
  // Pending member invitations are visible only to hosts.
  pendingHostMembers: HostMember[];
  guestPreview: {
    total: number;
    portraits: {
      initial: string;
      avatarHandle: string | null;
      avatar?: string | null;
    }[];
  } | null;
  // Only hosts and people who answered see how others answered.
  counts: Record<Answer, number> | null;
  // The event's one URL; null when the credential cannot be recovered.
  url: string | null;
  viewer: {
    isHost: boolean;
    isCreator: boolean;
    // A connected host invited this member; accepting makes them a host.
    hostInvited: boolean;
    // The inviting host's name while the invitation is usable.
    hostInvitedBy: string | null;
    response: Answer | null;
  };
};
export type EventItem = EventDetails & {
  isHost: boolean;
  hostInvited?: boolean;
  response: Answer | null;
  // Only hosts and people who answered see how others answered; everyone
  // else sees the combined Going and Maybe headcount.
  counts: Record<'going' | 'maybe', number> | null;
  guests: number;
  // A few Going and Maybe faces, on upcoming events only.
  portraits: {
    initial: string;
    avatarHandle: string | null;
    avatar?: string | null;
  }[];
};
