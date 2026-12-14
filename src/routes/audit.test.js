import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

const managerEmail = 'manager@example.org'
const serviceApp = 'catch-recording-app'
let counter = 0

const event = (overrides = {}) => {
  counter += 1
  return {
    eventId: crypto.randomUUID(),
    occurredAt: '2026-08-15T10:00:00Z',
    sourceService: 'catch-recording',
    recordType: 'trip',
    recordReference: {
      id: `trip-${counter}`,
      display: `A4535220260815${counter}`
    },
    action: { code: 'TRIP_SUBMITTED', text: 'Trip submitted via Web' },
    actor: {
      kind: 'user',
      id: 'u-ext',
      displayName: 'Peter Petrelli',
      role: null
    },
    vessel: { id: 'vessel-pz45', pln: 'PZ45', name: 'Quatro' },
    ...overrides
  }
}

describe('#audit events and history', () => {
  let server
  let kit

  const staffBearer = (name) =>
    kit.bearer('staff', {
      oid: `${name}-oid`,
      email: name === 'manager' ? managerEmail : `${name}@example.org`
    })
  const serviceBearer = (claims = {}) =>
    kit.bearer('staff', {
      azp: serviceApp,
      idtyp: 'app',
      oid: 'svc',
      ...claims
    })
  const send = async (method, url, { auth, payload } = {}) =>
    server.inject({
      method,
      url,
      payload,
      headers: auth ? { authorization: await auth } : {}
    })
  const ingest = (payload, auth = serviceBearer()) =>
    send('POST', '/v1/audit-events', { auth, payload })

  beforeAll(async () => {
    process.env.INITIAL_SERVICE_MANAGERS = JSON.stringify([
      { email: managerEmail, displayName: 'Mary Manager' }
    ])
    process.env.ENTRA_SERVICE_ALLOWED_APP_IDS = serviceApp
    kit = await createEntraTestKit()
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))
    await send('POST', '/v1/staff', {
      auth: staffBearer('manager'),
      payload: {
        email: 'helpline@example.org',
        displayName: 'helpline',
        roleKeys: ['helpline']
      }
    })
    server.app.referenceDataClient = {
      getVessel: async (id) => ({
        id,
        name: 'Quatro',
        pln: 'PZ45',
        rss: 'R',
        active: true
      })
    }
  })

  afterAll(async () => {
    delete process.env.INITIAL_SERVICE_MANAGERS
    delete process.env.ENTRA_SERVICE_ALLOWED_APP_IDS
    await server.stop({ timeout: 1000 })
  })

  describe('ingestion', () => {
    test('Should store a duplicate once and accept both submissions (AC-8.1)', async () => {
      const one = event()
      const first = await ingest(one)
      const second = await ingest({ events: [one] })

      expect(first.statusCode).toBe(202)
      expect(first.result.results[0].status).toBe('accepted')
      expect(second.statusCode).toBe(202)
      expect(second.result.results[0].status).toBe('duplicate')
      expect(
        await server.db
          .collection('audit-events')
          .countDocuments({ eventId: one.eventId })
      ).toBe(1)
    })

    test('Should accept a batch of 500 events within 2 seconds (PRD §9)', async () => {
      const events = Array.from({ length: 500 }, () => event())
      const started = performance.now()
      const res = await ingest({ events })
      const elapsed = performance.now() - started

      expect(res.statusCode).toBe(202)
      expect(elapsed).toBeLessThan(2000)
    })

    test('Should only accept allow-listed service credentials (AC-8.4)', async () => {
      const payload = event()
      const results = await Promise.all([
        ingest(payload, null),
        ingest(payload, staffBearer('manager')),
        ingest(payload, kit.bearer('user')),
        ingest(payload, serviceBearer({ azp: 'other-app' })),
        ingest(payload, serviceBearer({ idtyp: undefined }))
      ])

      expect(results.map((r) => r.statusCode)).toEqual([
        401, 403, 403, 403, 403
      ])
      expect(
        await server.db
          .collection('audit-events')
          .countDocuments({ eventId: payload.eventId })
      ).toBe(0)
    })

    test('Should return 207 with per-event results for invalid or future events', async () => {
      const good = event()
      const future = event({
        occurredAt: new Date(Date.now() + 10 * 60_000).toISOString()
      })
      const bad = event({ actor: undefined })
      const leaky = event({ details: { customerEmail: 'a@b.c' } })
      const { statusCode, result } = await ingest({
        events: [good, future, bad, leaky]
      })

      expect(statusCode).toBe(207)
      expect(result.results.map((r) => r.status)).toEqual([
        'accepted',
        'rejected',
        'rejected',
        'rejected'
      ])
      expect(result.results[1].error.code).toBe('OCCURRED_AT_IN_FUTURE')
      expect(result.results[2].error.code).toBe('INVALID_EVENT')
    })

    test('Should enforce the batch limit of 500 and accept exactly 500', async () => {
      const over = await ingest({
        events: Array.from({ length: 501 }, () => event())
      })
      const max = await ingest({
        events: Array.from({ length: 500 }, () => event())
      })

      expect(over.statusCode).toBe(422)
      expect(max.statusCode).toBe(202)
    })

    test('Should enrich a known subject user from the store', async () => {
      const { result: user } = await send('POST', '/v1/users', {
        auth: staffBearer('manager'),
        payload: {
          fullName: 'Enrich Me',
          assistedDigital: true,
          address: {
            line1: '1 Quay',
            townOrCity: 'Penzance',
            postcode: 'TR18 5HW'
          },
          administration: 'England',
          channel: 'web'
        }
      })
      const e = event({ subjectUser: { id: user.id } })
      await ingest(e)
      const stored = await server.db
        .collection('audit-events')
        .findOne({ eventId: e.eventId })

      expect(stored.subjectUser).toMatchObject({
        id: user.id,
        displayName: 'Enrich Me',
        userNumber: user.userNumber
      })
    })
  })

  describe('query and history', () => {
    const query = (qs, name = 'manager') =>
      send('GET', `/v1/audit-events${qs}`, { auth: staffBearer(name) })

    beforeAll(async () => {
      await ingest({
        events: [
          event({
            occurredAt: '2026-08-01T00:30:00+01:00',
            eventId: crypto.randomUUID(),
            vessel: { id: 'vessel-edge', pln: 'EDGE1', name: 'Edge' },
            recordReference: { id: 'edge-start', display: 'EDGE-START' }
          }),
          event({
            occurredAt: '2026-08-31T23:30:00+01:00',
            vessel: { id: 'vessel-edge', pln: 'EDGE1', name: 'Edge' },
            recordReference: { id: 'edge-end', display: 'EDGE-END' }
          }),
          event({
            occurredAt: '2026-09-01T00:30:00+01:00',
            vessel: { id: 'vessel-edge', pln: 'EDGE1', name: 'Edge' },
            recordReference: { id: 'edge-after', display: 'EDGE-AFTER' }
          }),
          event({
            occurredAt: '2026-07-31T23:30:00+01:00',
            vessel: { id: 'vessel-edge', pln: 'EDGE1', name: 'Edge' },
            recordReference: { id: 'edge-before', display: 'EDGE-BEFORE' }
          }),
          event({
            recordType: 'vessel',
            occurredAt: '2026-08-10T10:00:00Z',
            vessel: { id: 'vessel-pz45', pln: 'PZ45', name: 'Quatro' },
            recordReference: { id: 'v', display: 'PZ45' },
            action: { code: 'VESSEL_IMPORTED', text: 'Vessel imported' },
            sourceService: 'reference-data',
            actor: {
              kind: 'system',
              id: 's',
              displayName: 'Whatever',
              role: null
            }
          }),
          event({ vessel: { id: 'vessel-other', pln: 'XX1', name: 'Other' } })
        ]
      })
    })

    test('Should filter by type, whole London days and text, newest first (AC-8.2)', async () => {
      const { statusCode, result } = await query(
        '?recordType=trip&from=2026-08-01&to=2026-08-31&s=EDGE1&pageSize=100'
      )
      const refs = result.items.map((i) => i.recordReference.id)

      expect(statusCode).toBe(200)
      expect(refs).toContain('edge-start')
      expect(refs).toContain('edge-end')
      expect(refs).not.toContain('edge-after')
      expect(refs).not.toContain('edge-before')
      expect(result.items.every((i) => i.recordType === 'trip')).toBe(true)
      const times = result.items.map((i) => i.occurredAt)
      expect([...times].sort().reverse()).toEqual(times)
      expect(result.items[0]).toMatchObject({
        links: { recordType: 'trip' },
        vessel: { id: 'vessel-edge', pln: 'EDGE1' }
      })
    })

    test('Should paginate and reject malformed dates with 400', async () => {
      const paged = await query('?pageSize=2&page=2')
      const bad = await query('?from=2026-13-40')
      const tooBig = await query('?pageSize=101')

      expect(paged.result).toMatchObject({ page: 2, pageSize: 2 })
      expect(paged.result.items).toHaveLength(2)
      expect(bad.statusCode).toBe(400)
      expect(tooBig.statusCode).toBe(422)
    })

    test('Should deny audit read without the capability (AC-8.4)', async () => {
      expect((await query('', 'helpline')).statusCode).toBe(403)
      expect(
        (await send('GET', '/v1/audit-events', { auth: serviceBearer() }))
          .statusCode
      ).toBe(403)
    })

    test('Should expose the linking event in both histories (AC-7.1) without PII', async () => {
      const { result: user } = await send('POST', '/v1/users', {
        auth: staffBearer('manager'),
        payload: {
          fullName: 'History Person',
          assistedDigital: true,
          address: {
            line1: '1 Quay',
            townOrCity: 'Penzance',
            postcode: 'TR18 5HW'
          },
          administration: 'England',
          channel: 'web'
        }
      })
      await send('POST', '/v1/vessel-links', {
        auth: staffBearer('manager'),
        payload: {
          userId: user.id,
          vesselId: 'vessel-hist',
          role: 'Owner (Nominee)'
        }
      })
      await ingest(
        event({
          action: { code: 'TRIP_SUBMITTED', text: 'Trip submitted via Web' },
          subjectUser: { id: user.id }
        })
      )

      const userHistory = await send('GET', `/v1/users/${user.id}/history`, {
        auth: staffBearer('helpline')
      })
      const vesselHistory = await send(
        'GET',
        '/v1/vessels/vessel-hist/history',
        {
          auth: staffBearer('manager')
        }
      )
      const codes = userHistory.result.items.map((i) => i.action.code)

      expect(codes).toEqual(
        expect.arrayContaining([
          'USER_CREATED',
          'VESSEL_ADDED_TO_USER',
          'TRIP_SUBMITTED'
        ])
      )
      expect(userHistory.result.pageSize).toBe(10)
      expect(userHistory.result.items[0].performedBy).toHaveProperty('kind')
      expect(vesselHistory.result.pageSize).toBe(5)
      expect(vesselHistory.result.items.map((i) => i.action.code)).toEqual([
        'VESSEL_ADDED_TO_USER'
      ])
      expect(
        (
          await send('GET', '/v1/vessels/vessel-hist/history', {
            auth: staffBearer('helpline')
          })
        ).statusCode
      ).toBe(403)
    })

    test('Should have no update or delete path for events (AC-8.3)', async () => {
      const routes = server
        .table()
        .filter((route) => route.path.includes('audit-events'))
        .map((route) => route.method)

      expect(routes.sort()).toEqual(['get', 'post'])
    })
  })
})
