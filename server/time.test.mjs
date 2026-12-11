import assert from 'node:assert/strict'
import test from 'node:test'

import { at, day, fromField, grid, since, toField } from '../src/time.ts'

/** Run `fn` with the process in a given IANA zone, then restore whatever zone
 *  it had — these tests change `TZ` because `toField`/`fromField`/`day` are
 *  deliberately local-clock functions, and the only way to prove a schedule
 *  queue reads correctly for every org is to read it from more than one zone. */
function withTZ(tz, fn) {
  const prev = process.env.TZ
  process.env.TZ = tz
  try {
    return fn()
  } finally {
    if (prev === undefined) delete process.env.TZ
    else process.env.TZ = prev
  }
}

test('toField/fromField round-trip the same instant in several zones', () => {
  const ts = Math.floor(Date.UTC(2026, 5, 15, 9, 45) / 1000) // 2026-06-15 09:45 UTC
  for (const tz of ['UTC', 'America/New_York', 'Asia/Tokyo', 'Australia/Lord_Howe', 'Pacific/Chatham']) {
    withTZ(tz, () => {
      assert.equal(fromField(toField(ts)), ts, tz)
    })
  }
})

test('the same instant reads as a different wall clock per zone — a queue has one scheduled time, not one printed time', () => {
  const ts = Math.floor(Date.UTC(2026, 6, 1, 12, 0) / 1000) // noon UTC, 1 Jul 2026 (no DST ambiguity)
  assert.equal(withTZ('UTC', () => toField(ts)), '2026-07-01T12:00')
  assert.equal(withTZ('America/New_York', () => toField(ts)), '2026-07-01T08:00') // EDT, UTC-4
  assert.equal(withTZ('Asia/Tokyo', () => toField(ts)), '2026-07-01T21:00') // JST, UTC+9
  assert.equal(withTZ('Australia/Lord_Howe', () => toField(ts)), '2026-07-01T22:30') // +10:30 in southern winter
})

test('day() groups by the LOCAL calendar day, not UTC — an evening post does not jump to tomorrow', () => {
  // 2026-06-16 03:30 UTC is still 2026-06-15 23:30 in New York (EDT, UTC-4).
  const ts = Math.floor(Date.UTC(2026, 5, 16, 3, 30) / 1000)
  assert.equal(withTZ('America/New_York', () => day(ts)), '2026-06-15')
  assert.equal(withTZ('UTC', () => day(ts)), '2026-06-16')
  // And far enough east, the same instant is already into the next local day.
  assert.equal(withTZ('Asia/Tokyo', () => day(ts)), '2026-06-16')
})

test('spring-forward: the missing hour still round-trips either side of the jump', () => {
  // America/New_York, 2026-03-08: 01:59:59 EST is followed by 03:00:00 EDT.
  const before = Math.floor(Date.UTC(2026, 2, 8, 6, 59) / 1000) // 01:59 EST
  const after = Math.floor(Date.UTC(2026, 2, 8, 7, 1) / 1000) // 03:01 EDT
  withTZ('America/New_York', () => {
    assert.equal(toField(before), '2026-03-08T01:59')
    assert.equal(toField(after), '2026-03-08T03:01')
    assert.equal(fromField(toField(before)), before)
    assert.equal(fromField(toField(after)), after)
  })
})

test('fall-back: the repeated hour round-trips on each unambiguous side of the duplicate', () => {
  // America/New_York, 2026-11-01: 01:00-02:00 happens twice, EDT then EST.
  const beforeFold = Math.floor(Date.UTC(2026, 10, 1, 4, 30) / 1000) // 00:30 EDT
  const afterFold = Math.floor(Date.UTC(2026, 10, 1, 6, 30) / 1000) // 01:30 EST (second time)
  withTZ('America/New_York', () => {
    assert.equal(toField(beforeFold), '2026-11-01T00:30')
    assert.equal(fromField(toField(beforeFold)), beforeFold)
    assert.equal(toField(afterFold), '2026-11-01T01:30')
    // The field has no offset, so the ambiguous "01:30" resolves to one
    // instant consistently (the earlier, still-DST occurrence) rather than
    // throwing or picking randomly between the two real moments it could mean.
    assert.equal(fromField('2026-11-01T01:30'), Math.floor(Date.UTC(2026, 10, 1, 5, 30) / 1000))
  })
})

test('fromField/toField: empty and invalid input stay at zero rather than throwing', () => {
  assert.equal(fromField(''), 0)
  assert.equal(fromField('not a date'), 0)
  assert.equal(toField(0), '')
})

test('grid() lays out whole Monday-first weeks for a month, trimmed when the sixth row is pure padding', () => {
  const jan = grid(2026, 0) // January 2026: 1 Jan is a Thursday — fits in 5 rows
  assert.equal(jan.length, 35)
  assert.equal(jan[0].key, '2025-12-29')
  assert.equal(jan.at(-1).key, '2026-02-01')
  assert.equal(jan[0].inMonth, false)
  assert.equal(jan.find((d) => d.key === '2026-01-01').inMonth, true)

  const mar = grid(2026, 2) // March 2026: 1 Mar is a Sunday — spills into a 6th row
  assert.equal(mar.length, 42)
  assert.equal(mar[0].key, '2026-02-23')
  assert.equal(mar.at(-1).key, '2026-04-05')

  for (const g of [jan, mar]) {
    assert.equal(g[0].date.getDay(), 1, 'first cell is a Monday')
    assert.equal(g.at(-1).date.getDay(), 0, 'last cell is a Sunday')
    assert.equal(g.length % 7, 0, 'always whole weeks')
  }
})

test('grid() draws the same calendar regardless of the process zone', () => {
  const inNY = withTZ('America/New_York', () => grid(2026, 2).map((d) => d.key))
  const inTokyo = withTZ('Asia/Tokyo', () => grid(2026, 2).map((d) => d.key))
  assert.deepEqual(inNY, inTokyo)
})

test('since() picks the coarsest unit that still says something, and says ago vs in', () => {
  const base = 1_000_000_000
  const fakeNow = () => base
  const real = Date.now
  Date.now = () => fakeNow() * 1000
  try {
    assert.equal(since(0), '')
    assert.equal(since(base + 30), 'in 30 seconds')
    assert.equal(since(base - 1), '1 second ago')
    assert.equal(since(base + 90), 'in 2 minutes')
    assert.equal(since(base - 7200), '2 hours ago')
    assert.equal(since(base + 86400), 'in 1 day')
    assert.equal(since(base - 86400 * 3), '3 days ago')
    assert.equal(since(base + 86400 * 60), 'in 2 months')
  } finally {
    Date.now = real
  }
})

test('at() is empty for an unset time and otherwise names day, month and year', () => {
  assert.equal(at(0), '')
  const text = at(Math.floor(Date.UTC(2026, 2, 12, 0, 0) / 1000))
  assert.match(text, /2026/)
  assert.match(text, /Mar/)
})
