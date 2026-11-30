export function announcementSql(options: {
  announcement: string;
  inactiveDays: number;
  limit: number;
  now: number;
  queue: boolean;
}): string;
export function previewSql(options: {
  announcement: string;
  email: string;
  now: number;
}): string;
