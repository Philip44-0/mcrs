/** Days in a time zone (spec 13.6): the zone of the place, also when the browser is elsewhere. */

/** "2026-11-30": the day it is in the zone at this moment. */
export function dayIn(timeZone: string, date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** A "2026-11-30" day plus some days, as a day again. */
export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, date! + days)).toISOString().slice(0, 10);
}

/** How far the clock of the zone is ahead of UTC at this moment, in milliseconds. */
function offset(timeZone: string, time: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(time);
  const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return (
    Date.UTC(
      part('year'),
      part('month') - 1,
      part('day'),
      part('hour'),
      part('minute'),
      part('second'),
    ) - time
  );
}

/** The moment the day begins in the zone. */
export function midnightIn(day: string, timeZone: string): Date {
  const wall = Date.parse(`${day}T00:00:00.000Z`);
  // Twice: the first guess may lie on the other side of a change of the clocks.
  const guess = wall - offset(timeZone, wall);
  return new Date(wall - offset(timeZone, guess));
}
