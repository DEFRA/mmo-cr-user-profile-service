import Hapi from '@hapi/hapi'

const mocks = vi.hoisted(() => ({
  logWarn: vi.fn(),
  logError: vi.fn(),
  logDebug: vi.fn(),
  validate: vi.fn()
}))

vi.mock('#/common/helpers/logging/trace-log.js', () => ({
  logWarn: mocks.logWarn,
  logError: mocks.logError,
  logDebug: mocks.logDebug,
  logInfo: vi.fn()
}))
vi.mock('#/services/auth/entraConfig.js', () => ({
  resolveEntraConfig: () => ({})
}))
vi.mock('#/services/auth/entraTokenValidator.js', () => ({
  createEntraTokenValidator: () => mocks.validate
}))

const { auth, authStrategy } = await import('./auth.js')

describe('#auth plugin logging', () => {
  let server

  beforeAll(async () => {
    server = Hapi.server()
    await server.register({ plugin: auth, options: { entra: {} } })
    server.route({
      method: 'GET',
      path: '/secure',
      options: { auth: authStrategy },
      handler: () => 'ok'
    })
  })

  beforeEach(() => vi.clearAllMocks())

  const call = (authorization) =>
    server.inject({
      method: 'GET',
      url: '/secure',
      headers: authorization ? { authorization } : {}
    })

  test.each([
    ['missing bearer', undefined],
    ['malformed bearer', 'Bearer bad token']
  ])('logs a %s denial as a warning', async (_, header) => {
    const { statusCode } = await call(header)

    expect(statusCode).toBe(401)
    expect(mocks.logWarn).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'DENIED',
        data: { reason: 'BEARER_TOKEN_MISSING', statusCode: 401 }
      })
    )
    expect(mocks.logError).not.toHaveBeenCalled()
  })

  test('logs a rejected token (with a category) as a warning', async () => {
    mocks.validate.mockRejectedValue(
      Object.assign(new Error('bad'), { category: 'audience' })
    )

    const { statusCode } = await call('Bearer abc.def.ghi')

    expect(statusCode).toBe(401)
    expect(mocks.logWarn).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'DENIED',
        data: {
          reason: 'TOKEN_REJECTED',
          category: 'audience',
          statusCode: 401
        }
      })
    )
    expect(mocks.logError).not.toHaveBeenCalled()
  })

  test('logs an internal failure with no category as an error with the error', async () => {
    const failure = new Error('jwks unreachable')
    mocks.validate.mockRejectedValue(failure)

    const { statusCode } = await call('Bearer abc.def.ghi')

    expect(statusCode).toBe(401)
    expect(mocks.logError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'FAILURE',
        error: failure,
        data: { reason: 'TOKEN_VALIDATION_ERROR', statusCode: 401 }
      })
    )
    expect(mocks.logWarn).not.toHaveBeenCalled()
  })
})
