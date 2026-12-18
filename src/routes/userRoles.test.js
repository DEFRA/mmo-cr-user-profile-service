import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

const userId = '77964ce1-f9f4-4616-9ef3-30436204747d'

const storedUser = (overrides = {}) => ({
  id: userId,
  fullName: 'Test User',
  status: 'accepted',
  ...overrides
})

describe('#userRoles route', () => {
  let server
  let kit

  beforeAll(async () => {
    kit = await createEntraTestKit()
    // Dynamic import needed due to config being updated by vitest-mongodb
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    // Let the MongoDB driver's background topology monitor settle before any
    // test stops the server, otherwise a forced client close races an
    // in-flight heartbeat and raises an unhandled rejection unrelated to the
    // behaviour under test.
    await new Promise((resolve) => setTimeout(resolve, 300))
  })

  beforeEach(async () => {
    await server.db.collection('users').deleteMany({})
  })

  afterAll(async () => {
    await server.stop({ timeout: 1000 })
  })

  test('Should return roles built from the stored userVessels', async () => {
    await server.db.collection('users').insertOne(
      storedUser({
        userVessels: [
          { id: 'PH1234', legacyId: 'L2', role: 'Skipper' },
          { id: 'BM45', legacyId: 'L1', role: 'Owner' }
        ]
      })
    )
    const { statusCode, result } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: '/users/77964ce1-f9f4-4616-9ef3-30436204747d/roles'
    })

    expect(statusCode).toBe(200)
    expect(result).toEqual({
      schemaVersion: '1.0',
      definitionsVersion: '1',
      userId,
      roles: ['BM45--Owner', 'PH1234--Skipper'],
      principalId: userId,
      kind: 'user',
      displayName: 'Test User',
      status: 'accepted',
      capabilities: [],
      vesselLinks: [
        { vesselId: 'PH1234', role: 'Skipper' },
        { vesselId: 'BM45', role: 'Owner' }
      ]
    })
  })

  test('Should not fall back to the mock file for a mock-only user', async () => {
    const { result } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: `/users/${userId}/roles`
    })

    expect(result.roles).toEqual([])
  })

  test.each([
    ['without userVessels', {}],
    ['with empty userVessels', { userVessels: [] }]
  ])('Should return no roles for a user %s', async (_name, extra) => {
    await server.db.collection('users').insertOne(storedUser(extra))
    const { statusCode, result } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: `/users/${userId}/roles`
    })

    expect(statusCode).toBe(200)
    expect(result).toMatchObject({ roles: [], vesselLinks: [], kind: 'user' })
  })

  test('Should return no roles for a deactivated user', async () => {
    await server.db.collection('users').insertOne(
      storedUser({
        status: 'deactivated',
        userVessels: [{ id: 'BM45', legacyId: 'L1', role: 'Owner' }]
      })
    )
    const { result } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: `/users/${userId}/roles`
    })

    expect(result).toMatchObject({ roles: [], status: 'deactivated' })
    expect(result.vesselLinks).toEqual([])
  })

  test('Should answer 503 without internal detail when the lookup fails', async () => {
    const spy = vi.spyOn(server.db, 'collection').mockImplementationOnce(() => {
      throw new Error('db down at mongodb://secret')
    })
    const { statusCode, result } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: `/users/${userId}/roles`
    })
    spy.mockRestore()

    expect(statusCode).toBe(503)
    expect(JSON.stringify(result)).not.toContain('secret')
  })

  test('Should return an empty role collection for an unknown user', async () => {
    const { statusCode, result } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: '/users/unknown-user-id/roles'
    })

    expect(statusCode).toBe(200)
    expect(result).toEqual({
      schemaVersion: '1.0',
      definitionsVersion: '1',
      userId: 'unknown-user-id',
      roles: []
    })
  })

  test('Should accept a valid JWT without any capability check (AC-A.6)', async () => {
    const { statusCode } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: '/users/77964ce1-f9f4-4616-9ef3-30436204747d/roles'
    })

    expect(statusCode).toBe(200)
  })

  test('Should accept a valid staff JWT that has no local provisioning', async () => {
    const { statusCode } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('staff') },
      url: '/users/77964ce1-f9f4-4616-9ef3-30436204747d/roles'
    })

    expect(statusCode).toBe(200)
  })

  test('Should reject a request without a token', async () => {
    const { statusCode } = await server.inject({
      method: 'GET',
      url: '/users/77964ce1-f9f4-4616-9ef3-30436204747d/roles'
    })

    expect(statusCode).toBe(401)
  })

  test('Should reject an invalid token', async () => {
    const { statusCode } = await server.inject({
      method: 'GET',
      headers: { authorization: 'Bearer not.a.jwt' },
      url: '/users/77964ce1-f9f4-4616-9ef3-30436204747d/roles'
    })

    expect(statusCode).toBe(401)
  })
})
