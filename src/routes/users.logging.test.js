import Boom from '@hapi/boom'

const mocks = vi.hoisted(() => ({
  logInfo: vi.fn(),
  logDebug: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  getRequiredUser: vi.fn()
}))

vi.mock('#/common/helpers/logging/trace-log.js', () => ({
  logInfo: mocks.logInfo,
  logDebug: mocks.logDebug,
  logError: mocks.logError,
  logWarn: mocks.logWarn
}))
vi.mock('#/services/users/userService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getRequiredUser: mocks.getRequiredUser
}))

const { users } = await import('./users.js')

const getUser = users.find(
  (route) => route.path === '/v1/users/{userId}'
).handler

describe('#users routes logging', () => {
  beforeEach(() => vi.clearAllMocks())

  test('a failing handler rethrows without a duplicate route-level failure log', async () => {
    const failure = Boom.notFound('missing')
    mocks.getRequiredUser.mockRejectedValue(failure)

    await expect(
      getUser({ db: {}, params: { userId: 'u1' }, logger: {} }, {})
    ).rejects.toBe(failure)

    expect(mocks.logError).not.toHaveBeenCalled()
    expect(mocks.logWarn).not.toHaveBeenCalled()
  })

  test('a successful GET logs at debug, not info', async () => {
    const response = {
      header: vi.fn().mockReturnThis(),
      code: vi.fn().mockReturnThis()
    }
    mocks.getRequiredUser.mockResolvedValue({
      id: 'u1',
      version: 1,
      status: 'created',
      invitation: { status: 'none' }
    })

    await getUser(
      {
        db: {},
        params: { userId: 'u1' },
        logger: {},
        app: { staff: { capabilities: [] } }
      },
      { response: () => response }
    )

    expect(mocks.logDebug).toHaveBeenCalledWith(
      expect.objectContaining({ fn: 'getUserHandler', message: 'SUCCESS' })
    )
    expect(mocks.logInfo).not.toHaveBeenCalled()
  })
})
