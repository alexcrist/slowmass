import { Dialog } from '../../ui/Dialog';
import { CopyLink } from '../../ui/CopyLink';

// Copies the event's one URL, which also lets people join slowmass.
export function EventLinkDialog({
  url,
  onClose,
}: {
  url: string;
  onClose: () => void;
}) {
  return (
    <Dialog title="Invite people" onClose={onClose}>
      <p className="event-link-description">
        Text the event link to anyone. It works even if they’re not on slowmass.
      </p>
      <CopyLink url={url} name="event link" />
    </Dialog>
  );
}
