describe('#router', () => {
  let server

  beforeAll(async () => {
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

  test('Should register all Mock User Profile Service routes', () => {
    const routes = server
      .table()
      .map((route) => `${route.method.toUpperCase()} ${route.path}`)

    expect(routes).toEqual(
      expect.arrayContaining([
        'GET /health',
        'POST /identity/token-claims',
        'GET /users/{entraObjectId}/roles',
        'GET /roles-definitions/services/{serviceId}',
        'GET /v1/staff/me',
        'GET /v1/admin-roles',
        'POST /v1/staff',
        'GET /v1/staff',
        'GET /v1/staff/{id}',
        'PUT /v1/staff/{id}/roles',
        'POST /v1/staff/{id}/deactivation',
        'POST /v1/staff/{id}/reactivation',
        'POST /v1/users',
        'GET /v1/users',
        'GET /v1/users/{userId}',
        'PATCH /v1/users/{userId}',
        'POST /v1/users/{userId}/deactivation',
        'POST /v1/users/{userId}/reactivation',
        'POST /v1/users/{userId}/invitations',
        'POST /v1/users/{userId}/invitations/revoke',
        'POST /v1/invitations/accept'
      ])
    )
  })
})
