import { londonDayStart, londonRange } from './londonDates.js'

describe('#londonDates', () => {
  test('Should start a summer day at 23:00 UTC the previous day (BST)', () => {
    expect(londonDayStart('2026-08-01').toISOString()).toBe(
      '2026-07-31T23:00:00.000Z'
    )
  })

  test('Should start a winter day at 00:00 UTC (GMT)', () => {
    expect(londonDayStart('2026-01-15').toISOString()).toBe(
      '2026-01-15T00:00:00.000Z'
    )
  })

  test('Should handle the clock-change days', () => {
    expect(londonDayStart('2026-03-29').toISOString()).toBe(
      '2026-03-29T00:00:00.000Z'
    )
    expect(londonDayStart('2026-10-25').toISOString()).toBe(
      '2026-10-24T23:00:00.000Z'
    )
  })

  test('Should reject malformed or impossible dates', () => {
    expect(londonDayStart('2026-13-01')).toBeNull()
    expect(londonDayStart('2026-02-30')).toBeNull()
    expect(londonDayStart('01/08/2026')).toBeNull()
    expect(londonRange('nope', undefined)).toBeNull()
  })

  test('Should make the end of the range exclusive of the day after `to`', () => {
    const { start, end } = londonRange('2026-08-01', '2026-08-31')

    expect(start.toISOString()).toBe('2026-07-31T23:00:00.000Z')
    expect(end.toISOString()).toBe('2026-08-31T23:00:00.000Z')
    expect(londonRange(undefined, undefined)).toEqual({
      start: undefined,
      end: undefined
    })
  })
})
