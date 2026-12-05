// New event as a light outline pill: in the phone header on Events, and at the
// top of the Events list on desktop, where the header is hidden.
export function NewEventLink({ className }: { className?: string }) {
  return (
    <a
      className={className ? `new-event-link ${className}` : 'new-event-link'}
      href="#new-event"
    >
      <span>
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
        New event
      </span>
    </a>
  );
}
