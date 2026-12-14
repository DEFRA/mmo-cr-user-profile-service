import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

vi.mock(
  '#/services/userRoles/userRoleDataSource.js',
  async (importOriginal) => ({
    ...(await importOriginal()),
    loadUserRoleAssignments: () => ({
      schemaVersion: '1.0',
      definitionsVersion: '1',
      updatedAt: '2026-11-05T00:00:00Z',
      users: [
        {
          entraObjectId: '77964ce1-f9f4-4616-9ef3-30436204747d',
          roles: ['BM45--Owner', 'PH1234--Skipper']
        }
      ]
    })
  })
)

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

  afterAll(async () => {
    await server.stop({ timeout: 1000 })
  })

  test('Should return assigned roles for a known user', async () => {
    const { statusCode, result } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: '/users/77964ce1-f9f4-4616-9ef3-30436204747d/roles'
    })

    expect(statusCode).toBe(200)
    expect(result).toEqual({
      schemaVersion: '1.0',
      definitionsVersion: '1',
      userId: '77964ce1-f9f4-4616-9ef3-30436204747d',
      roles: ['BM45--Owner', 'PH1234--Skipper']
    })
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
