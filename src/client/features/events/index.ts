import { lazy } from 'react';
const eventsScreen = () => import('./EventsPage');
const eventScreen = () => import('./EventPage');
export const EventsPage = lazy(() =>
  eventsScreen().then((module) => ({ default: module.EventsPage })),
);
export const EventRoute = lazy(() =>
  eventScreen().then((module) => ({ default: module.EventRoute })),
);
// Start downloading a screen's code when a finger lands on its link.
export function preloadEventsScreen() {
  void eventsScreen().catch(() => {});
}
export function preloadEventScreen() {
  void eventScreen().catch(() => {});
}
export { eventListPath, eventPath } from './paths';
export { NewEventLink } from './NewEventLink';

export { EventPreview, type EventPreviewDetails } from './EventPreview';

export const EventForm = lazy(() =>
  import('./EventForm').then((module) => ({ default: module.EventForm })),
);

export const EditEvent = lazy(() =>
  import('./EventForm').then((module) => ({ default: module.EditEvent })),
);
