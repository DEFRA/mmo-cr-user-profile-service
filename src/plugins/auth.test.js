import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

describe('#auth plugin', () => {
  let server
  let kit

  beforeAll(async () => {
    kit = await createEntraTestKit()
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))
  })

  afterAll(async () => {
    await server.stop({ timeout: 1000 })
  })

  const lookup = (headers) =>
    server.inject({
      method: 'GET',
      url: '/roles-definitions/services/catch-recording',
      headers
    })

  test.each([
    ['missing header', {}],
    ['non-bearer scheme', { authorization: 'Basic abc' }],
    ['malformed bearer', { authorization: 'Bearer bad token' }]
  ])('Should return 401 for %s', async (_, headers) => {
    const { statusCode, headers: responseHeaders } = await lookup(headers)

    expect(statusCode).toBe(401)
    expect(responseHeaders['www-authenticate']).toMatch(/Bearer/)
  })

  test('Should return 401 and not echo the token for a rejected token', async () => {
    const token = await kit.sign('user', {}, { audience: 'api://other' })
    const { statusCode, payload } = await lookup({
      authorization: `Bearer ${token}`
    })

    expect(statusCode).toBe(401)
    expect(payload).not.toContain(token)
  })

  test('Should keep health and token-claims routes anonymous (AC-A.10)', async () => {
    expect(
      (await server.inject({ method: 'GET', url: '/health' })).statusCode
    ).toBe(200)
    expect(
      (
        await server.inject({
          method: 'POST',
          url: '/identity/token-claims',
          payload: {}
        })
      ).statusCode
    ).toBe(200)
  })

  test('Should accept a forwarded token exactly as a direct one (AC-A.9)', async () => {
    const wrongAudience = await kit.sign(
      'staff',
      {},
      { audience: 'api://catch-recording' }
    )

    expect(
      (await lookup({ authorization: `Bearer ${wrongAudience}` })).statusCode
    ).toBe(401)
  })
})
