const mockLogger = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
  error: vi.fn()
}))
vi.mock('./logging/logger.js', () => ({ createLogger: () => mockLogger }))

const { v1FailAction } = await import('./api-error.js')

describe('#v1FailAction', () => {
  test('logs only the error type and issue count, then throws the 422 envelope', () => {
    const logger = { warn: vi.fn() }
    const error = Object.assign(
      new Error('"email" jane@example.org is not valid'),
      {
        name: 'ValidationError',
        details: [
          { type: 'any.required', path: ['email'] },
          { type: 'string.pattern.base', path: ['address', 'postcode'] }
        ]
      }
    )

    let thrown
    try {
      v1FailAction({ logger }, {}, error)
    } catch (caught) {
      thrown = caught
    }

    expect(thrown.output.statusCode).toBe(422)
    expect(thrown.output.payload.error.details).toHaveLength(2)
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(
      '[REQUEST-VALIDATION][REQUEST][v1FailAction][FAILURE][{"errorType":"ValidationError","issueCount":2}]'
    )
    expect(logger.warn.mock.calls[0][0]).not.toContain('jane@example.org')
  })

  test('falls back to the shared logger when the request has none', () => {
    expect(() => v1FailAction(undefined, {}, undefined)).toThrow()
    expect(mockLogger.warn).toHaveBeenCalledWith(
      '[REQUEST-VALIDATION][REQUEST][v1FailAction][FAILURE][{}]'
    )
  })
})
