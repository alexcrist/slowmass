export function announcementSql(options: {
  announcement: string;
  inactiveDays: number;
  limit: number;
  now: number;
  queue: boolean;
}): string;
