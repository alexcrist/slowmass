import { expect, it } from 'vitest';
import {
  clockTime,
  currentTimeZone,
  eventDay,
  eventGroup,
  eventSoon,
  eventWhen,
  fromZoned,
  zonedInput,
  zoneName,
} from './time';

it('converts wall-clock inputs in the event time zone, including across DST', () => {
  const zone = 'America/Los_Angeles';
  expect(fromZoned('2026-10-24', '19:00', zone)).toBe(
    Date.UTC(2026, 9, 25, 2, 0),
  );
  expect(fromZoned('2026-12-24', '19:00', zone)).toBe(
    Date.UTC(2026, 11, 25, 3, 0),
  );
  // The repeated hour on the fall-back night resolves to one instant.
  expect(fromZoned('2026-11-01', '01:30', zone)).toBe(
    Date.UTC(2026, 10, 1, 8, 30),
  );
  // A skipped spring-forward time moves past the gap.
  expect(fromZoned('2026-03-08', '02:30', zone)).toBe(
    Date.UTC(2026, 2, 8, 10, 30),
  );
  expect(fromZoned('2026-07-01', '09:15', 'Asia/Kolkata')).toBe(
    Date.UTC(2026, 6, 1, 3, 45),
  );
  expect(fromZoned('2026-7-1', '9:15', zone)).toBeNull();
  for (const [ms, timeZone] of [
    [Date.UTC(2026, 9, 25, 2, 0), zone],
    [Date.UTC(2026, 0, 1, 23, 59), 'Europe/London'],
    [Date.UTC(2026, 5, 30, 18, 45), 'Australia/Adelaide'],
  ] as const) {
    const input = zonedInput(ms, timeZone);
    expect(fromZoned(input.date, input.time, timeZone)).toBe(ms);
  }
  expect(zonedInput(Date.UTC(2026, 9, 25, 2, 0), zone)).toEqual({
    date: '2026-10-24',
    time: '19:00',
  });
});

it('formats event times in the event time zone with its name', () => {
  const zone = 'America/New_York';
  const start = Date.UTC(2030, 0, 5, 0, 0);
  const when = eventWhen({
    startsAt: start,
    endsAt: start + 3 * 3600000,
    timeZone: zone,
  });
  expect(when.date).toContain('January 4');
  expect(when.date).toContain('2030');
  expect(when.start).toMatch(/7:00/);
  expect(when.end).toMatch(/10:00/);
  expect(when.start?.includes('EST')).toBe(currentTimeZone() !== zone);
  const overnight = eventWhen({
    startsAt: start,
    endsAt: start + 30 * 3600000,
    timeZone: zone,
  });
  expect(overnight.date).toMatch(/January 4/);
  expect(overnight.end).toMatch(/Jan 6/);
  expect(eventWhen({ startsAt: start, endsAt: null, timeZone: zone })).toEqual({
    date: when.date,
    start: when.start,
    end: null,
  });
});

it('says how soon an event starts by the calendar in its time zone', () => {
  const zone = 'America/Los_Angeles';
  // Wednesday, Dec 2, 2026, 11 PM in Los Angeles (already Thursday in UTC).
  const now = Date.UTC(2026, 11, 3, 7, 0);
  const at = (day: number, hour: number) =>
    fromZoned(`2026-12-${String(day).padStart(2, '0')}`, `${hour}:00`, zone)!;
  const soon = (startsAt: number) =>
    eventSoon({ startsAt, endsAt: null, timeZone: zone }, now).day;
  expect(soon(fromZoned('2026-12-02', '23:30', zone)!)).toBe('Today');
  // Started events say when they end, or when they started.
  expect(
    eventSoon(
      { startsAt: at(2, 19), endsAt: at(2, 23) + 1800000, timeZone: zone },
      now,
    ),
  ).toEqual({ day: 'Now', time: expect.stringMatching(/^until 11:30/) });
  expect(
    eventSoon({ startsAt: at(2, 19), endsAt: at(3, 10), timeZone: zone }, now)
      .time,
  ).toMatch(/^until Thu.*10:00/);
  expect(
    eventSoon({ startsAt: at(2, 19), endsAt: null, timeZone: zone }, now).time,
  ).toMatch(/^since 7:00/);
  expect(soon(at(3, 10))).toBe('Tomorrow');
  expect(soon(at(5, 10))).toMatch(/Saturday/);
  expect(soon(at(8, 15))).toMatch(/Tuesday/);
  expect(soon(at(9, 15))).toMatch(/Wed.*Dec.*9/);
  expect(soon(at(9, 15))).not.toMatch(/2026/);
  expect(
    eventSoon({ startsAt: at(5, 10), endsAt: null, timeZone: zone }, now).time,
  ).toMatch(/10:00/);
  expect(
    eventDay({ startsAt: Date.UTC(2025, 10, 24, 20), timeZone: zone }, now),
  ).toMatch(/Nov.*24.*2025/);
});

it('groups upcoming events by how soon they start in their time zone', () => {
  const zone = 'America/Los_Angeles';
  // Wednesday, Dec 2, 2026, 11 PM in Los Angeles.
  const now = Date.UTC(2026, 11, 3, 7, 0);
  const group = (date: string) =>
    eventGroup(
      { startsAt: fromZoned(date, '12:00', zone)!, timeZone: zone },
      now,
    );
  expect(eventGroup({ startsAt: now - 60000, timeZone: zone }, now)).toBe(
    'Happening now',
  );
  expect(group('2026-12-03')).toBe('This week');
  expect(group('2026-12-08')).toBe('This week');
  expect(group('2026-12-09')).toMatch(/^Later in December$/);
  expect(group('2027-01-02')).toMatch(/^January 2027$/);
  // A later month of this year has no year.
  expect(
    eventGroup(
      { startsAt: Date.UTC(2026, 11, 20), timeZone: zone },
      Date.UTC(2026, 9, 1),
    ),
  ).toBe('December');
});

it('formats time-input values and zone names for the event editor', () => {
  expect(clockTime('19:05')).toMatch(/7:05/);
  expect(clockTime('00:30')).toMatch(/12:30/);
  expect(clockTime('7:05')).toBe('');
  const zone = 'America/Los_Angeles';
  expect(zoneName(Date.UTC(2030, 0, 5, 3, 0), zone)).toBe(
    currentTimeZone() === zone ? '' : 'PST',
  );
  expect(zoneName(Date.UTC(2030, 6, 5, 3, 0), zone)).toBe(
    currentTimeZone() === zone ? '' : 'PDT',
  );
});

it('omits the viewer’s own time zone on both lines', () => {
  const timeZone = currentTimeZone();
  const startsAt = Date.UTC(2030, 0, 4, 12);
  const endsAt = startsAt + 3600000;
  const clock = new Intl.DateTimeFormat(undefined, {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  });
  expect(eventWhen({ startsAt, endsAt, timeZone })).toMatchObject({
    start: clock.format(startsAt),
    end: clock.format(endsAt),
  });
});
