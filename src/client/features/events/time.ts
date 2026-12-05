// Event times are UTC instants shown and edited in the event's time zone, so
// guests elsewhere see the host's wall-clock time with its zone name.
type Parts = Record<
  'year' | 'month' | 'day' | 'hour' | 'minute' | 'second',
  number
>;
function zonedParts(ms: number, timeZone: string): Parts {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(ms))
      .map((part) => [part.type, Number(part.value)]),
  );
  return values as Parts;
}
function offset(ms: number, timeZone: string) {
  const parts = zonedParts(ms, timeZone);
  const wall = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return wall - (ms - (((ms % 1000) + 1000) % 1000));
}
const pad = (value: number) => String(value).padStart(2, '0');

export function currentTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
// Values for date and time inputs showing an instant in a time zone.
export function zonedInput(ms: number, timeZone: string) {
  const parts = zonedParts(ms, timeZone);
  return {
    date: `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`,
    time: `${pad(parts.hour)}:${pad(parts.minute)}`,
  };
}
// The instant for a wall-clock date and time in a time zone. A second pass
// corrects the offset across daylight-saving changes; skipped local times move
// forward by the gap.
export function fromZoned(date: string, time: string, timeZone: string) {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const clock = /^(\d{2}):(\d{2})$/.exec(time);
  if (!day || !clock) return null;
  const wall = Date.UTC(
    Number(day[1]),
    Number(day[2]) - 1,
    Number(day[3]),
    Number(clock[1]),
    Number(clock[2]),
  );
  const first = wall - offset(wall, timeZone);
  const second = wall - offset(first, timeZone);
  const shows = (ms: number) => {
    const input = zonedInput(ms, timeZone);
    return input.date === date && input.time === time;
  };
  if (shows(second)) return second;
  return shows(first) ? first : Math.max(first, second);
}

type When = { startsAt: number; endsAt: number | null; timeZone: string };
function sameDay(a: number, b: number, timeZone: string) {
  const x = zonedParts(a, timeZone);
  const y = zonedParts(b, timeZone);
  return x.year === y.year && x.month === y.month && x.day === y.day;
}
function isViewerZone(timeZone: string) {
  return (
    new Intl.DateTimeFormat(undefined, { timeZone }).resolvedOptions()
      .timeZone === currentTimeZone()
  );
}
export function eventWhen({ startsAt, endsAt, timeZone }: When) {
  const date = new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year:
      zonedParts(startsAt, timeZone).year ===
      zonedParts(Date.now(), timeZone).year
        ? undefined
        : 'numeric',
  }).format(startsAt);
  const options: Intl.DateTimeFormatOptions = {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: isViewerZone(timeZone) ? undefined : 'short',
  };
  const time = new Intl.DateTimeFormat(undefined, options);
  const endFormat =
    endsAt !== null && !sameDay(startsAt, endsAt, timeZone)
      ? new Intl.DateTimeFormat(undefined, {
          ...options,
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        })
      : time;
  return {
    date,
    start: time.format(startsAt),
    end: endsAt === null ? null : endFormat.format(endsAt),
  };
}
// A time input's wall-clock value, such as 19:00, in the viewer's format.
export function clockTime(value: string) {
  const clock = /^(\d{2}):(\d{2})$/.exec(value);
  if (!clock) return '';
  return new Intl.DateTimeFormat(undefined, {
    timeZone: 'UTC',
    hour: 'numeric',
    minute: '2-digit',
  }).format(Date.UTC(2000, 0, 1, Number(clock[1]), Number(clock[2])));
}
// The time zone's short name at an instant, such as PST or PDT.
export function zoneName(ms: number, timeZone: string) {
  if (isViewerZone(timeZone)) return '';
  return (
    new Intl.DateTimeFormat(undefined, { timeZone, timeZoneName: 'short' })
      .formatToParts(ms)
      .find((part) => part.type === 'timeZoneName')?.value ?? timeZone
  );
}
// The calendar-page badge beside the date: a short month over the day, in
// the event's time zone.
export function dateBadge(ms: number, timeZone: string) {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { timeZone, ...options }).format(ms);
  return { month: format({ month: 'short' }), day: format({ day: 'numeric' }) };
}

// Whole calendar days from one instant to another in a time zone.
function dayNumber(ms: number, timeZone: string) {
  const { year, month, day } = zonedParts(ms, timeZone);
  return Date.UTC(year, month - 1, day) / 86400000;
}
// How soon an event starts, by the calendar in its time zone: Now (with when
// it ends) once it has started, then Today, Tomorrow, a weekday within the
// next week, then a short date. The time follows separately, with its zone
// abbreviation when it differs.
export function eventSoon(
  { startsAt, endsAt, timeZone }: When,
  now = Date.now(),
): { day: string; time: string } {
  const days = dayNumber(startsAt, timeZone) - dayNumber(now, timeZone);
  const clock: Intl.DateTimeFormatOptions = {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: isViewerZone(timeZone) ? undefined : 'short',
  };
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(undefined, { timeZone, ...options }).format(
      startsAt,
    );
  if (startsAt <= now) {
    if (endsAt === null) return { day: 'Now', time: `since ${format(clock)}` };
    const end = new Intl.DateTimeFormat(
      undefined,
      sameDay(endsAt, now, timeZone) ? clock : { ...clock, weekday: 'short' },
    ).format(endsAt);
    return { day: 'Now', time: `until ${end}` };
  }
  const day =
    days <= 0
      ? 'Today'
      : days === 1
        ? 'Tomorrow'
        : days < 7
          ? format({ weekday: 'long' })
          : eventDay({ startsAt, timeZone }, now);
  return { day, time: format(clock) };
}
// The heading an upcoming event is listed under, by the calendar in its time
// zone: Happening now, This week (the next seven days, matching the weekday
// names above), the rest of this month, then each month, with its year when
// it is not this one.
export function eventGroup(
  { startsAt, timeZone }: Omit<When, 'endsAt'>,
  now = Date.now(),
) {
  if (startsAt <= now) return 'Happening now';
  if (dayNumber(startsAt, timeZone) - dayNumber(now, timeZone) < 7)
    return 'This week';
  const starts = zonedParts(startsAt, timeZone);
  const today = zonedParts(now, timeZone);
  const month = new Intl.DateTimeFormat(undefined, {
    timeZone,
    month: 'long',
    year: starts.year === today.year ? undefined : 'numeric',
  }).format(startsAt);
  return starts.year === today.year && starts.month === today.month
    ? `Later in ${month}`
    : month;
}
// A short date such as "Tue, Nov 24", with the year when it is not this one.
export function eventDay(
  { startsAt, timeZone }: Omit<When, 'endsAt'>,
  now = Date.now(),
) {
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year:
      zonedParts(startsAt, timeZone).year === zonedParts(now, timeZone).year
        ? undefined
        : 'numeric',
  }).format(startsAt);
}
