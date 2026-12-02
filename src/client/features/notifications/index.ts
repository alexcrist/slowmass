import { lazy } from 'react';

export { useNotificationCount } from './useNotificationCount';
export { observeReadActivity } from './visibility';
export {
  UnreadActivityProvider,
  useOpenedActivity,
  useSeenActivity,
} from './seen';

const activityScreen = () => import('./Notifications');
export const Notifications = lazy(() =>
  activityScreen().then((module) => ({
    default: module.Notifications,
  })),
);
// Start downloading Activity's code when a finger lands on its link.
export function preloadActivityScreen() {
  void activityScreen().catch(() => {});
}
export { activityPagePath } from './paths';
export { Unsubscribe } from './Unsubscribe';
export const NotificationSettings = lazy(() =>
  import('./NotificationSettings').then((module) => ({
    default: module.NotificationSettings,
  })),
);
