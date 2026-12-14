const LONDON = 'Europe/London'
const MS_PER_MINUTE = 60_000
const DAY_AND_HALF_MS = 129_600_000
const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/

const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: LONDON,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric'
})

function offsetMinutes(instant) {
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map(({ type, value }) => [type, +value])
  )
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute
  )

  return Math.round((asUtc - instant.getTime()) / MS_PER_MINUTE)
}

/**
 * Returns the UTC instant at which the given calendar day (YYYY-MM-DD)
 * starts in Europe/London, or null if the value is not a real date.
 */
export function londonDayStart(value) {
  const match = isoDate.exec(value ?? '')
  if (!match) {
    return null
  }

  const [, year, month, day] = match.map(Number)
  const utcMidnight = Date.UTC(year, month - 1, day)
  const check = new Date(utcMidnight)

  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null
  }

  // Offsets are at most +1h, so resolve against the instant itself
  const guess = new Date(utcMidnight - offsetMinutes(check) * MS_PER_MINUTE)
  return new Date(utcMidnight - offsetMinutes(guess) * MS_PER_MINUTE)
}

/** Inclusive whole-day bounds [from start, day after `to` start) in Europe/London. */
export function londonRange(from, to) {
  const start = from ? londonDayStart(from) : undefined
  const endDay = to ? londonDayStart(to) : undefined

  if ((from && !start) || (to && !endDay)) {
    return null
  }

  const end = endDay
    ? londonDayStart(
        new Date(endDay.getTime() + DAY_AND_HALF_MS).toISOString().slice(0, 10)
      )
    : undefined

  return { start, end }
}
