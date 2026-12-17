import Boom from '@hapi/boom'

import { apiError } from '#/common/helpers/api-error.js'

const mockLogger = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
  error: vi.fn()
}))
vi.mock('./logger.js', () => ({ createLogger: () => mockLogger }))

const { logFailure } = await import('./log-failure.js')

const entry = (error) => ({
  journey: 'PROFILE',
  entity: 'ACCOUNT',
  fn: 'amendUser',
  message: 'FAILURE',
  error,
  logger: mockLogger
})

describe('#logFailure', () => {
  beforeEach(() => vi.clearAllMocks())

  test('logs an expected 4xx API error as a warning with status and code only', () => {
    logFailure(entry(apiError(409, 'EMAIL_IN_USE', 'jane@example.org in use')))

    expect(mockLogger.error).not.toHaveBeenCalled()
    expect(mockLogger.warn).toHaveBeenCalledTimes(1)
    expect(mockLogger.warn).toHaveBeenCalledWith(
      '[PROFILE][ACCOUNT][amendUser][FAILURE][{"statusCode":409,"code":"EMAIL_IN_USE"}]'
    )
  })

  test('logs a plain Boom 4xx with no code, and no error object or stack', () => {
    logFailure(entry(Boom.notFound('missing')))

    const { calls } = mockLogger.warn.mock
    expect(calls).toHaveLength(1)
    expect(calls[0]).toHaveLength(1)
    expect(calls[0][0]).toBe(
      '[PROFILE][ACCOUNT][amendUser][FAILURE][{"statusCode":404}]'
    )
  })

  test('keeps logError for a 5xx Boom error', () => {
    logFailure(entry(Boom.badGateway('upstream down')))

    expect(mockLogger.warn).not.toHaveBeenCalled()
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      expect.stringContaining('upstream down')
    )
  })

  test('keeps logError for a non-Boom error', () => {
    logFailure(entry(new Error('db down')))

    expect(mockLogger.warn).not.toHaveBeenCalled()
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      '[PROFILE][ACCOUNT][amendUser][FAILURE][Error][db down]'
    )
  })

  test('keeps logError when there is no error', () => {
    logFailure(entry(undefined))

    expect(mockLogger.error).toHaveBeenCalledWith(
      '[PROFILE][ACCOUNT][amendUser][FAILURE]'
    )
  })
})
