import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

const managerEmail = 'manager@example.org'
const owner = 'Owner (Nominee)'
const skipper = 'Skipper (Master)'
const vessels = {
  'v-1': { id: 'v-1', name: 'Sea Star', pln: 'PZ1', rss: 'A1', active: true },
  'v-2': { id: 'v-2', name: 'Wave', pln: 'PZ2', rss: 'A2', active: true },
  'v-old': { id: 'v-old', name: 'Old', pln: 'PZ3', rss: 'A3', active: false }
}

describe('#vessel links', () => {
  let server
  let kit
  const getVessel = vi.fn(async (id) => vessels[id] ?? null)

  const call = async (method, url, { as = 'manager', payload } = {}) => {
    const authorization = as.startsWith('subject:')
      ? await kit.bearer('user', { oid: as.slice(8) })
      : await kit.bearer('staff', {
          oid: `${as}-oid`,
          email: as === 'manager' ? managerEmail : `${as}@example.org`
        })

    return server.inject({
      method,
      url,
      payload,
      headers: { authorization }
    })
  }

  const createUser = async (overrides = {}) => {
    const { result } = await call('POST', '/v1/users', {
      payload: {
        fullName: 'Jane Doe',
        assistedDigital: true,
        address: {
          line1: '1 Quay',
          townOrCity: 'Penzance',
          postcode: 'TR18 5HW'
        },
        administration: 'England',
        channel: 'web',
        ...overrides
      }
    })

    return result
  }
  const link = (payload, as) =>
    call('POST', '/v1/vessel-links', { as, payload })

  beforeAll(async () => {
    process.env.INITIAL_SERVICE_MANAGERS = JSON.stringify([
      { email: managerEmail, displayName: 'Mary Manager' }
    ])
    kit = await createEntraTestKit()
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))

    for (const [name, role] of [
      ['fdst', 'fdst'],
      ['reader', 'other-operations']
    ]) {
      await call('POST', '/v1/staff', {
        payload: {
          email: `${name}@example.org`,
          displayName: name,
          roleKeys: [role]
        }
      })
    }
  })

  beforeEach(() => {
    server.app.referenceDataClient = { getVessel }
  })

  afterAll(async () => {
    delete process.env.INITIAL_SERVICE_MANAGERS
    await server.stop({ timeout: 1000 })
  })

  test('Should create a link with a vessel snapshot and audit it (AC-4.2)', async () => {
    const user = await createUser()
    const { statusCode, result } = await link(
      { userId: user.id, vesselId: 'v-1', role: owner },
      'manager'
    )
    const event = await server.db.collection('audit-events').findOne({
      'action.code': 'VESSEL_ADDED_TO_USER',
      'recordReference.id': user.id
    })

    expect(statusCode).toBe(201)
    expect(result).toMatchObject({
      userId: user.id,
      vesselId: 'v-1',
      role: owner,
      vesselSnapshot: { name: 'Sea Star', pln: 'PZ1', rss: 'A1' }
    })
    expect(event.subjectUser).toMatchObject({ id: user.id })
    expect(event.vessel).toEqual({ id: 'v-1', pln: 'PZ1', name: 'Sea Star' })
  })

  test('Should reject a duplicate user-vessel pair with 409 (AC-4.1)', async () => {
    const user = await createUser()
    const payload = { userId: user.id, vesselId: 'v-1', role: skipper }
    await link(payload, 'manager')
    const { statusCode, result } = await link(
      { ...payload, role: owner },
      'manager'
    )

    expect(statusCode).toBe(409)
    expect(result.error.code).toBe('LINK_ALREADY_EXISTS')
  })

  test('Should let FDST link a Skipper but not an Owner (AC-4.2)', async () => {
    const user = await createUser()
    const denied = await link(
      { userId: user.id, vesselId: 'v-1', role: owner },
      'fdst'
    )
    const allowed = await link(
      { userId: user.id, vesselId: 'v-1', role: skipper },
      'fdst'
    )
    const noCapability = await link(
      { userId: user.id, vesselId: 'v-2', role: skipper },
      'reader'
    )

    expect(denied.statusCode).toBe(403)
    expect(denied.result.error.code).toBe('ROLE_NOT_PERMITTED')
    expect(allowed.statusCode).toBe(201)
    expect(noCapability.statusCode).toBe(403)
  })

  test('Should reject deactivated users, unknown users, unknown and inactive vessels (AC-4.3)', async () => {
    const user = await createUser()
    const other = await createUser()
    await call('POST', `/v1/users/${other.id}/deactivation`)

    const results = await Promise.all([
      link({ userId: other.id, vesselId: 'v-1', role: owner }),
      link({ userId: 'missing', vesselId: 'v-1', role: owner }),
      link({ userId: user.id, vesselId: 'nope', role: owner }),
      link({ userId: user.id, vesselId: 'v-old', role: owner })
    ])

    expect(results.map((r) => r.statusCode)).toEqual([409, 404, 422, 422])
    expect(results[0].result.error.code).toBe('USER_DEACTIVATED')
    expect(results[2].result.error.code).toBe('UNKNOWN_VESSEL')
    expect(results[3].result.error.code).toBe('VESSEL_INACTIVE')
  })

  test('Should validate the payload and the role value', async () => {
    const { statusCode } = await link({
      userId: 'x',
      vesselId: 'v-1',
      role: 'Crew'
    })

    expect(statusCode).toBe(422)
  })

  test('Should fail closed with 503 when Reference Data is unavailable', async () => {
    const user = await createUser()
    server.app.referenceDataClient = {
      getVessel: async () => {
        throw new Error('timeout')
      }
    }
    const { statusCode, result } = await link({
      userId: user.id,
      vesselId: 'v-1',
      role: owner
    })
    const count = await server.db
      .collection('vessel-links')
      .countDocuments({ userId: user.id })

    expect(statusCode).toBe(503)
    expect(result.error.code).toBe('REFERENCE_DATA_UNAVAILABLE')
    expect(count).toBe(0)
  })

  test('Should list by user or vessel, require a filter and embed users', async () => {
    const user = await createUser({ fullName: 'Listed Person' })
    await link({ userId: user.id, vesselId: 'v-2', role: owner })

    const byUser = await call('GET', `/v1/vessel-links?userId=${user.id}`, {
      as: 'reader'
    })
    const byVessel = await call('GET', '/v1/vessel-links?vesselId=v-2', {
      as: 'reader'
    })
    const none = await call('GET', '/v1/vessel-links', { as: 'reader' })

    expect(byUser.result.items).toHaveLength(1)
    expect(byUser.result.items[0].user).toBeUndefined()
    expect(byVessel.result.items[0].user).toMatchObject({
      id: user.id,
      fullName: 'Listed Person'
    })
    expect(byVessel.headers['cache-control']).toBe('no-store')
    expect(none.statusCode).toBe(422)
  })

  test('Should delete a link, keep audit history, and restrict FDST to Skipper links', async () => {
    const user = await createUser()
    const ownerLink = (
      await link({ userId: user.id, vesselId: 'v-1', role: owner })
    ).result
    const skipperLink = (
      await link({ userId: user.id, vesselId: 'v-2', role: skipper })
    ).result

    const denied = await call('DELETE', `/v1/vessel-links/${ownerLink.id}`, {
      as: 'fdst'
    })
    const removed = await call('DELETE', `/v1/vessel-links/${skipperLink.id}`, {
      as: 'fdst'
    })
    const missing = await call('DELETE', `/v1/vessel-links/${skipperLink.id}`)
    const event = await server.db.collection('audit-events').findOne({
      'action.code': 'VESSEL_REMOVED_FROM_USER',
      'recordReference.id': user.id,
      'vessel.id': 'v-2'
    })

    expect(denied.statusCode).toBe(403)
    expect(removed.statusCode).toBe(204)
    expect(missing.statusCode).toBe(404)
    expect(event.subjectUser.id).toBe(user.id)
    expect(event.vessel.id).toBe('v-2')
  })

  test('Should surface links in the role lookup, and drop them on deactivation or removal (AC-4.4)', async () => {
    const user = await createUser()
    await server.db
      .collection('users')
      .updateOne(
        { id: user.id },
        { $set: { identity: { subjectId: 'lookup-sub' }, status: 'accepted' } }
      )
    const created = (
      await link({ userId: user.id, vesselId: 'v-1', role: owner })
    ).result
    await link({ userId: user.id, vesselId: 'v-2', role: skipper })
    const lookup = () =>
      kit
        .bearer('staff', { oid: 'reader-oid', email: 'reader@example.org' })
        .then((authorization) =>
          server.inject({
            method: 'GET',
            url: '/users/lookup-sub/roles',
            headers: { authorization }
          })
        )

    const first = await lookup()
    expect(first.statusCode).toBe(200)
    expect(first.result.roles).toEqual(['v-1--Owner', 'v-2--Skipper'])
    expect(first.result.vesselLinks).toEqual([
      { vesselId: 'v-1', role: owner },
      { vesselId: 'v-2', role: skipper }
    ])

    await call('DELETE', `/v1/vessel-links/${created.id}`)
    expect((await lookup()).result.roles).toEqual(['v-2--Skipper'])

    await call('POST', `/v1/users/${user.id}/deactivation`)
    const deactivated = (await lookup()).result
    expect(deactivated.roles).toEqual([])
    expect(deactivated.vesselLinks).toEqual([])
  })
})
