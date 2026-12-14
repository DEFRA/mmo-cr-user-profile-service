import { seededAdminRoles } from '#/services/staff/adminRoleSeed.js'
import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

const managerEmail = 'manager@example.org'
const FORBIDDEN = 403
const userRead = 'user-profile.users.read'
const manage = 'user-profile.users.manage'
const staffManage = 'user-profile.staff.manage'

// FDST limited writes are deferred (README), so the *-limited capabilities do not yet open PATCH or deactivation
// route x accepted capabilities (any one grants access), per PRD 4.2 / section 7
const routes = [
  ['GET', '/v1/users', [userRead]],
  ['POST', '/v1/users', [manage, 'user-profile.users.create']],
  ['GET', '/v1/users/u-1', [userRead]],
  ['PATCH', '/v1/users/u-1', [manage]],
  ['POST', '/v1/users/u-1/deactivation', ['user-profile.users.deactivate']],
  ['POST', '/v1/users/u-1/reactivation', ['user-profile.users.deactivate']],
  ['POST', '/v1/users/u-1/invitations', [manage]],
  ['POST', '/v1/users/u-1/invitations/revoke', [manage]],
  ['GET', '/v1/vessel-links', [userRead]],
  [
    'POST',
    '/v1/vessel-links',
    [
      'user-profile.vessel-links.manage',
      'user-profile.vessel-links.manage-skipper'
    ]
  ],
  ['GET', '/v1/notes', ['user-profile.notes.read']],
  ['POST', '/v1/notes', ['user-profile.notes.write']],
  ['GET', '/v1/audit-events', ['user-profile.audit.read']],
  ['GET', '/v1/users/u-1/history', [userRead]],
  ['GET', '/v1/vessels/v-1/history', ['user-profile.audit.read']],
  ['GET', '/v1/service-notice/admin', ['user-profile.service-notice.write']],
  ['PUT', '/v1/service-notice', ['user-profile.service-notice.write']],
  ['DELETE', '/v1/service-notice', ['user-profile.service-notice.write']],
  [
    'POST',
    '/v1/users/u-1/assisted-access',
    ['user-profile.assisted-access.create']
  ],
  ['GET', '/v1/staff', [staffManage]],
  ['POST', '/v1/staff', [staffManage]],
  ['GET', '/v1/staff/s-1', [staffManage]],
  ['PUT', '/v1/staff/s-1/roles', [staffManage]],
  ['POST', '/v1/staff/s-1/deactivation', [staffManage]],
  ['POST', '/v1/staff/s-1/reactivation', [staffManage]]
]

describe('#authorisationMatrix', () => {
  let server
  let kit

  const bearer = (name) =>
    kit.bearer('staff', { oid: `${name}-oid`, email: `${name}@example.org` })

  beforeAll(async () => {
    process.env.INITIAL_SERVICE_MANAGERS = JSON.stringify([
      { email: managerEmail, displayName: 'Mary Manager' }
    ])
    kit = await createEntraTestKit()
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))

    const managerToken = await kit.bearer('staff', {
      oid: 'manager-oid',
      email: managerEmail
    })

    for (const role of seededAdminRoles) {
      await server.inject({
        method: 'POST',
        url: '/v1/staff',
        headers: { authorization: managerToken },
        payload: {
          email: `${role.key}@example.org`,
          displayName: role.key,
          roleKeys: [role.key]
        }
      })
    }
  })

  afterAll(async () => {
    delete process.env.INITIAL_SERVICE_MANAGERS
    await server.stop({ timeout: 0 })
  })

  test('seeds the eight admin roles', () => {
    expect(seededAdminRoles).toHaveLength(8)
  })

  describe.each(seededAdminRoles.map((role) => [role.key, role]))(
    'role %s',
    (_key, role) => {
      test.each(routes)('%s %s', async (method, url, accepted) => {
        const res = await server.inject({
          method,
          url,
          payload: ['POST', 'PUT', 'PATCH'].includes(method) ? {} : undefined,
          headers: { authorization: await bearer(role.key) }
        })
        const allowed = accepted.some((cap) => role.capabilities.includes(cap))

        if (allowed) {
          expect(res.statusCode).not.toBe(FORBIDDEN)
        } else {
          expect(res.statusCode).toBe(FORBIDDEN)
        }
      })
    }
  )

  test.each(routes)('end-user tokens cannot use %s %s', async (method, url) => {
    const res = await server.inject({
      method,
      url,
      payload: ['POST', 'PUT', 'PATCH'].includes(method) ? {} : undefined,
      headers: { authorization: await kit.bearer('user', { oid: 'user-oid' }) }
    })

    expect(res.statusCode).toBe(FORBIDDEN)
  })
})
