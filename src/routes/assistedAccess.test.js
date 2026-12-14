import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

const managerEmail = 'manager@example.org'
const serviceAppId = 'catch-recording-app'
const launchUrl = 'https://catch.example.org/start'
const OK = 200
const CREATED = 201
const NO_CONTENT = 204
const FORBIDDEN = 403
const NOT_FOUND = 404
const CONFLICT = 409
const MS_PER_MINUTE = 60_000

describe('#assistedAccess', () => {
  let server
  let kit
  let user
  let config

  const staffToken = async (as) =>
    kit.bearer('staff', {
      oid: `${as}-oid`,
      email: as === 'manager' ? managerEmail : `${as}@example.org`
    })
  const call = async (method, url, { as = 'manager', payload } = {}) => {
    const authorization =
      as === 'service'
        ? await kit.bearer('staff', {
            azp: serviceAppId,
            idtyp: 'app',
            oid: 'svc'
          })
        : await staffToken(as)

    return server.inject({ method, url, payload, headers: { authorization } })
  }
  const start = (as, userId = user.id) =>
    call('POST', `/v1/users/${userId}/assisted-access`, { as })
  const validate = (grantId, as = 'service') =>
    call('GET', `/v1/assisted-access/${grantId}`, { as })
  const makeUser = async (fullName) =>
    (
      await call('POST', '/v1/users', {
        payload: {
          fullName,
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
    ).result

  beforeAll(async () => {
    process.env.INITIAL_SERVICE_MANAGERS = JSON.stringify([
      { email: managerEmail, displayName: 'Mary Manager' }
    ])
    process.env.ENTRA_SERVICE_ALLOWED_APP_IDS = serviceAppId
    process.env.ASSISTED_ACCESS_LAUNCH_URL = launchUrl
    kit = await createEntraTestKit()
    ;({ config } = await import('#/config.js'))
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))
    for (const role of ['helpline', 'licensing']) {
      await call('POST', '/v1/staff', {
        payload: {
          email: `${role}@example.org`,
          displayName: role,
          roleKeys: [role === 'licensing' ? 'licensing' : 'helpline']
        }
      })
    }
    user = await makeUser('Assisted Person')
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('creates a grant with launch URL and a 60 minute lifetime', async () => {
    const before = Date.now()
    const res = await start('helpline')

    expect(res.statusCode).toBe(CREATED)
    expect(res.result.user).toEqual({
      id: user.id,
      fullName: 'Assisted Person'
    })
    expect(new URL(res.result.launchUrl).searchParams.get('grantId')).toBe(
      res.result.grantId
    )
    const lifetime = new Date(res.result.expiresAt).getTime() - before

    expect(lifetime).toBeGreaterThan(59 * MS_PER_MINUTE)
    expect(lifetime).toBeLessThan(61 * MS_PER_MINUTE)
  })

  test('service validation reports staff, user and status without capabilities', async () => {
    const { grantId } = (await start('helpline')).result
    const res = await validate(grantId)

    expect(res.statusCode).toBe(OK)
    expect(res.result).toMatchObject({
      grantId,
      status: 'active',
      staff: { displayName: 'helpline' },
      user: { id: user.id, displayName: 'Assisted Person' }
    })
    expect(res.result.capabilities).toBeUndefined()
    expect(res.headers['cache-control']).toMatch(/^private, max-age=\d+$/)
  })

  test('a new grant revokes the previous one for the same staff and user', async () => {
    const first = (await start('helpline')).result.grantId
    const second = (await start('helpline')).result.grantId

    expect((await validate(first)).result.status).toBe('revoked')
    expect((await validate(second)).result.status).toBe('active')
  })

  test('concurrent starts leave exactly one active grant', async () => {
    const other = await makeUser('Concurrent Person')
    const results = await Promise.all(
      [1, 2, 3].map(() => start('helpline', other.id))
    )
    const created = results.filter((r) => r.statusCode === CREATED)
    const statuses = await Promise.all(
      created.map(async (r) => (await validate(r.result.grantId)).result.status)
    )

    expect(created.length).toBeGreaterThan(0)
    expect(statuses.filter((s) => s === 'active')).toHaveLength(1)
    results
      .filter((r) => r.statusCode !== CREATED)
      .forEach((r) => expect(r.statusCode).toBe(CONFLICT))
  })

  test('refuses a deactivated user (AC-10.1)', async () => {
    const gone = await makeUser('Gone Person')
    await call('POST', `/v1/users/${gone.id}/deactivation`)
    const res = await start('helpline', gone.id)

    expect(res.statusCode).toBe(CONFLICT)
    expect(res.result.error.code).toBe('USER_DEACTIVATED')
  })

  test('forbids callers without the capability (AC-10.3) and unknown users', async () => {
    expect((await start('licensing')).statusCode).toBe(FORBIDDEN)
    expect((await start('helpline', 'missing')).statusCode).toBe(NOT_FOUND)
  })

  test('only the creator or a Service Manager can end a grant (AC-10.2)', async () => {
    const { grantId } = (await start('helpline')).result

    expect(
      (
        await call('DELETE', `/v1/assisted-access/${grantId}`, {
          as: 'licensing'
        })
      ).statusCode
    ).toBe(FORBIDDEN)
    expect(
      (
        await call('DELETE', `/v1/assisted-access/${grantId}`, {
          as: 'manager'
        })
      ).statusCode
    ).toBe(NO_CONTENT)
    expect((await validate(grantId)).result.status).toBe('revoked')
    expect(
      (
        await call('DELETE', `/v1/assisted-access/${grantId}`, {
          as: 'helpline'
        })
      ).statusCode
    ).toBe(NO_CONTENT)
    expect((await validate('unknown')).statusCode).toBe(NOT_FOUND)
  })

  test('reports expired grants (AC-10.2)', async () => {
    const { grantId } = (await start('helpline')).result
    const { validateGrant } =
      await import('#/services/assistedAccess/assistedAccessService.js')
    const later = new Date(Date.now() + 61 * MS_PER_MINUTE)
    const { body, maxAgeSeconds } = await validateGrant(server.db, grantId, {
      now: later
    })

    expect(body.status).toBe('expired')
    expect(maxAgeSeconds).toBe(0)
  })

  test('validation is service-credential only', async () => {
    const { grantId } = (await start('helpline')).result

    expect((await validate(grantId, 'manager')).statusCode).toBe(FORBIDDEN)
    expect(
      (
        await server.inject({
          method: 'GET',
          url: `/v1/assisted-access/${grantId}`
        })
      ).statusCode
    ).not.toBe(OK)
  })

  test('audits start and end against the user with the staff actor', async () => {
    const audited = await makeUser('Audited Person')
    const { grantId } = (await start('helpline', audited.id)).result
    await call('DELETE', `/v1/assisted-access/${grantId}`, { as: 'helpline' })
    const history = await call('GET', `/v1/users/${audited.id}/history`)
    const events = history.result.items.filter((e) =>
      e.action.code.startsWith('ASSISTED_ACCESS')
    )

    expect(events.map((e) => e.action.code).sort()).toEqual([
      'ASSISTED_ACCESS_ENDED',
      'ASSISTED_ACCESS_STARTED'
    ])
    expect(events[0].performedBy.displayName).toBe('helpline')
  })

  test('fails closed when no launch URL is configured', async () => {
    config.set('assistedAccess.launchUrl', '')
    const res = await start('helpline')

    config.set('assistedAccess.launchUrl', launchUrl)
    expect(res.statusCode).toBe(503)
  })
})
