import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

const managerEmail = 'manager@example.org'
const url = '/v1/service-notice'
const forbidden = 403
const unauthorised = 401

describe('#serviceNotice', () => {
  let server
  let kit

  const call = async (
    method,
    path,
    { as = 'manager', payload, headers } = {}
  ) =>
    server.inject({
      method,
      url: path,
      payload,
      headers: {
        ...(as
          ? {
              authorization: await kit.bearer('staff', {
                oid: `${as}-oid`,
                email: as === 'manager' ? managerEmail : `${as}@example.org`
              })
            }
          : {}),
        ...headers
      }
    })

  beforeAll(async () => {
    process.env.INITIAL_SERVICE_MANAGERS = JSON.stringify([
      { email: managerEmail, displayName: 'Mary Manager' }
    ])
    kit = await createEntraTestKit()
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))
    await call('POST', '/v1/staff', {
      payload: {
        email: 'helpline@example.org',
        displayName: 'helpline',
        roleKeys: ['helpline']
      }
    })
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('anonymous GET returns an empty notice with cache headers', async () => {
    const res = await call('GET', url, { as: null })

    expect(res.statusCode).toBe(200)
    expect(res.result).toEqual({ message: null, updatedAt: null })
    expect(res.headers['cache-control']).toBe('public, max-age=60')
    expect(res.headers.etag).toBeDefined()
  })

  test('Service Manager sets, trims and publishes the notice', async () => {
    const put = await call('PUT', url, {
      payload: { message: '  Down at 6pm ' }
    })

    expect(put.statusCode).toBe(200)
    expect(put.result.updatedBy).toEqual({
      displayName: 'Mary Manager',
      role: expect.any(String)
    })

    const get = await call('GET', url, { as: null })

    expect(get.result.message).toBe('Down at 6pm')
    expect(get.result.updatedBy).toBeUndefined()

    const cached = await call('GET', url, {
      as: null,
      headers: { 'if-none-match': get.headers.etag }
    })

    expect(cached.statusCode).toBe(304)

    const admin = await call('GET', `${url}/admin`)

    expect(admin.result.updatedBy.displayName).toBe('Mary Manager')
  })

  test('audits updates and clears', async () => {
    const del = await call('DELETE', url)

    expect(del.statusCode).toBe(204)
    expect((await call('GET', url, { as: null })).result.message).toBeNull()

    const audit = await call('GET', '/v1/audit-events?recordType=service')
    const codes = audit.result.items.map((e) => e.action.code)

    expect(codes).toEqual(
      expect.arrayContaining([
        'SERVICE_NOTICE_UPDATED',
        'SERVICE_NOTICE_CLEARED'
      ])
    )
  })

  test.each([
    [undefined, 'REQUIRED'],
    ['   ', 'REQUIRED'],
    ['x'.repeat(501), 'TOO_LONG']
  ])('rejects invalid message %#', async (message, code) => {
    const res = await call('PUT', url, { payload: { message } })

    expect(res.statusCode).toBe(422)
    expect(res.result.error.details[0]).toMatchObject({
      field: 'message',
      code
    })
  })

  test('accepts exactly 500 characters', async () => {
    const res = await call('PUT', url, {
      payload: { message: 'x'.repeat(500) }
    })

    expect(res.statusCode).toBe(200)
  })

  test('non-Service-Manager writes are forbidden', async () => {
    for (const [method, path] of [
      ['PUT', url],
      ['DELETE', url],
      ['GET', `${url}/admin`]
    ]) {
      const res = await call(method, path, {
        as: 'helpline',
        payload: method === 'PUT' ? { message: 'hi' } : undefined
      })

      expect(res.statusCode).toBe(forbidden)
    }
  })

  test('unauthenticated writes are rejected', async () => {
    const res = await call('PUT', url, { as: null, payload: { message: 'hi' } })

    expect(res.statusCode).toBe(unauthorised)
  })
})
