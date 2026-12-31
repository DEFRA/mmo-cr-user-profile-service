import { createEntraTestKit } from '#/test-utils/entraTestKit.js'
import { auditCollection } from '#/services/audit/auditWriter.js'

const OK = 200
const CREATED = 201
const UNPROCESSABLE = 422
const UNAUTHORIZED = 401
const FORBIDDEN = 403
const managerEmail = 'manager@example.org'
const staffRoutes = [
  ['GET', '/v1/staff/me'],
  ['GET', '/v1/admin-roles'],
  ['GET', '/v1/staff'],
  ['GET', '/v1/users'],
  ['GET', '/v1/notes?subjectType=user&subjectId=u-1'],
  ['GET', '/v1/service-notice/admin'],
  ['GET', '/v1/audit-events']
]

describe('#staff auth bypass (CRAR-561)', () => {
  let kit
  let server

  const startServer = async (env) => {
    vi.resetModules()
    delete process.env.STAFF_AUTH_BYPASS_ENABLED
    delete process.env.ENVIRONMENT
    for (const [name, value] of Object.entries(env)) {
      process.env[name] = value
    }
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))
  }

  const call = (method, url, { headers, payload } = {}) =>
    server.inject({ method, url, headers, payload })

  beforeAll(async () => {
    process.env.INITIAL_SERVICE_MANAGERS = JSON.stringify([
      { email: managerEmail, displayName: 'Mary Manager' }
    ])
    kit = await createEntraTestKit()
  })

  afterAll(() => {
    delete process.env.INITIAL_SERVICE_MANAGERS
    delete process.env.STAFF_AUTH_BYPASS_ENABLED
    delete process.env.ENVIRONMENT
  })

  describe('when the bypass is enabled in a permitted environment', () => {
    beforeAll(() =>
      startServer({ STAFF_AUTH_BYPASS_ENABLED: 'true', ENVIRONMENT: 'local' })
    )

    afterAll(() => server.stop({ timeout: 0 }))

    test.each(staffRoutes)(
      'Should serve %s %s without a token or any staff role',
      async (method, url) => {
        const { statusCode } = await call(method, url)

        expect(statusCode).toBe(OK)
      }
    )

    test('Should ignore an invalid token on a staff route', async () => {
      const { statusCode } = await call('GET', '/v1/staff/me', {
        headers: { authorization: 'Bearer not.a.token' }
      })

      expect(statusCode).toBe(OK)
    })

    test('Should grant full administrator access to the bypass principal', async () => {
      const { result } = await call('GET', '/v1/staff/me')

      expect(result).toMatchObject({
        id: 'staff-auth-bypass',
        roles: [{ key: 'staff-auth-bypass' }]
      })
      expect(result.capabilities).toEqual(
        expect.arrayContaining([
          'user-profile.staff.manage',
          'user-profile.users.manage',
          'user-profile.audit.read'
        ])
      )
    })

    test('Should let an admin provision staff and attribute the action to the bypass principal', async () => {
      const created = await call('POST', '/v1/staff', {
        payload: {
          email: 'tester@example.org',
          displayName: 'Test User',
          roleKeys: ['full-ops']
        }
      })
      const audit = await server.db.collection(auditCollection).findOne({
        'recordReference.id': created.result.id
      })

      expect(created.statusCode).toBe(CREATED)
      expect(audit.actor.id).toBe('staff-auth-bypass')
    })

    test('Should keep payload validation on staff routes', async () => {
      const { statusCode } = await call('POST', '/v1/staff', {
        payload: { email: 'not-an-email' }
      })

      expect(statusCode).toBe(UNPROCESSABLE)
    })

    test('Should still reject an external route with no token', async () => {
      const { statusCode } = await call('POST', '/v1/invitations/accept', {
        payload: {}
      })

      expect(statusCode).toBe(UNAUTHORIZED)
    })

    test('Should still reject an external route with an invalid token', async () => {
      const { statusCode } = await call('POST', '/v1/invitations/accept', {
        headers: { authorization: 'Bearer not.a.token' },
        payload: {}
      })

      expect(statusCode).toBe(UNAUTHORIZED)
    })

    test('Should still apply normal authentication and validation to an external route with a valid token', async () => {
      const { statusCode } = await call('POST', '/v1/invitations/accept', {
        headers: { authorization: await kit.bearer('user') },
        payload: {}
      })

      expect(statusCode).toBe(UNPROCESSABLE)
    })

    test('Should not let spoofed staff headers open an external or service route', async () => {
      const headers = {
        'x-user-kind': 'staff',
        'x-staff-auth-bypass': 'true',
        'x-roles': 'service-manager'
      }

      const external = await call('POST', '/v1/invitations/accept', {
        headers,
        payload: {}
      })
      const service = await call('POST', '/v1/audit-events', {
        headers,
        payload: {}
      })

      expect(external.statusCode).toBe(UNAUTHORIZED)
      expect(service.statusCode).toBe(UNAUTHORIZED)
    })

    test('Should keep health anonymous', async () => {
      expect((await call('GET', '/health')).statusCode).toBe(OK)
    })
  })

  describe.each([
    ['the flag is false', { STAFF_AUTH_BYPASS_ENABLED: 'false' }],
    ['the flag is absent', {}],
    [
      'the environment is prod even though the flag is true',
      { STAFF_AUTH_BYPASS_ENABLED: 'true', ENVIRONMENT: 'prod' }
    ],
    [
      'the environment is not permitted even though the flag is true',
      { STAFF_AUTH_BYPASS_ENABLED: 'true', ENVIRONMENT: 'ext-test' }
    ]
  ])('when %s', (_, env) => {
    beforeAll(() => startServer(env))

    afterAll(() => server.stop({ timeout: 0 }))

    test.each(staffRoutes)(
      'Should reject %s %s without a token',
      async (method, url) => {
        const { statusCode } = await call(method, url)

        expect(statusCode).toBe(UNAUTHORIZED)
      }
    )

    test('Should reject an invalid token on a staff route', async () => {
      const { statusCode } = await call('GET', '/v1/staff/me', {
        headers: { authorization: 'Bearer not.a.token' }
      })

      expect(statusCode).toBe(UNAUTHORIZED)
    })

    test('Should keep existing authentication and authorisation for a valid staff token', async () => {
      const headers = {
        authorization: await kit.bearer('staff', {
          oid: 'manager-oid',
          email: managerEmail
        })
      }

      expect((await call('GET', '/v1/staff/me', { headers })).statusCode).toBe(
        OK
      )
    })

    test('Should refuse a user token on a staff route', async () => {
      const { statusCode } = await call('GET', '/v1/staff/me', {
        headers: { authorization: await kit.bearer('user') }
      })

      expect(statusCode).toBe(FORBIDDEN)
    })

    test('Should keep external routes rejecting a missing token', async () => {
      const { statusCode } = await call('POST', '/v1/invitations/accept', {
        payload: {}
      })

      expect(statusCode).toBe(UNAUTHORIZED)
    })
  })
})
