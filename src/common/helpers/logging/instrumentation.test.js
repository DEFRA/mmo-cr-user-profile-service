const mockLogger = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
  error: vi.fn()
}))
vi.mock('./logger.js', () => ({ createLogger: () => mockLogger }))

const { failAction } = await import('../fail-action.js')
const { findUserById, findUserBySubject } =
  await import('#/services/users/userService.js')
const { requireServiceCapability, serviceCapabilities } =
  await import('#/services/auth/serviceAuthorisation.js')

describe('#structured log instrumentation', () => {
  test('failAction logs only the error type and issue count', () => {
    const error = Object.assign(new Error('"email" jane@example.org invalid'), {
      name: 'ValidationError',
      details: [{}, {}]
    })

    expect(() => failAction({}, {}, error)).toThrow(error)
    expect(mockLogger.warn).toHaveBeenCalledWith(
      '[REQUEST-VALIDATION][REQUEST][failAction][FAILURE][{"errorType":"ValidationError","issueCount":2}]'
    )
  })

  test('a failing read is logged and the same error is rethrown', async () => {
    const failure = new Error('db down')
    const db = {
      collection: () => ({ findOne: vi.fn().mockRejectedValue(failure) })
    }

    await expect(findUserById(db, 'user-1')).rejects.toBe(failure)
    await expect(findUserBySubject(db, 'subject-1')).rejects.toBe(failure)

    const messages = mockLogger.error.mock.calls.map(([, message]) => message)
    expect(messages).toEqual([
      '[PROFILE][ACCOUNT][findUserById][FAILURE][Error][db down]',
      '[PROFILE][ACCOUNT][findUserBySubject][FAILURE][Error][db down]'
    ])
  })

  test('MongoDB driver error messages (which can embed values) are redacted', async () => {
    const failure = Object.assign(
      new Error('E11000 dup key: { emailLower: "jane@example.org" }'),
      { name: 'MongoServerError', code: 11000 }
    )
    const db = {
      collection: () => ({ findOne: vi.fn().mockRejectedValue(failure) })
    }

    await expect(findUserById(db, 'user-1')).rejects.toBe(failure)

    const [{ err }, message] = mockLogger.error.mock.calls.at(-1)
    expect(message).toBe(
      '[PROFILE][ACCOUNT][findUserById][FAILURE][11000][E11000 dup key: { REDACTED }]'
    )
    expect(err.message).not.toContain('jane@example.org')
    expect(err.name).toBe('MongoServerError')
  })

  test('a successful read logs only whether a record was found', async () => {
    const db = {
      collection: () => ({
        findOne: vi.fn().mockResolvedValue({ id: 'user-1', email: 'a@b.c' })
      })
    }

    await findUserById(db, 'user-1')

    expect(mockLogger.debug).toHaveBeenCalledWith(
      '[PROFILE][ACCOUNT][findUserById][SUCCESS][{"found":true}]'
    )
  })

  test('a denied service capability is logged as a warning without identifiers', () => {
    const { method } = requireServiceCapability(serviceCapabilities.auditWrite)
    const request = {
      auth: { credentials: { kind: 'user', subjectId: 'subject-1' } },
      logger: mockLogger
    }

    expect(() => method(request, { continue: Symbol('continue') })).toThrow()
    const [message] = mockLogger.warn.mock.calls[0]
    expect(message).toBe(
      '[AUTHORIZATION][SERVICE-CREDENTIAL][requireServiceCapability][DENIED][{"reason":"SERVICE_CREDENTIAL_REQUIRED","capability":"user-profile.audit.write","statusCode":403}]'
    )
    expect(message).not.toContain('subject-1')
  })

  test('a granted service capability is logged at debug', () => {
    const { method } = requireServiceCapability(serviceCapabilities.auditWrite)
    const proceed = Symbol('continue')

    expect(
      method(
        { auth: { credentials: { kind: 'service' } }, logger: mockLogger },
        { continue: proceed }
      )
    ).toBe(proceed)
    expect(mockLogger.debug).toHaveBeenCalledWith(
      '[AUTHORIZATION][SERVICE-CREDENTIAL][requireServiceCapability][SUCCESS][{"capability":"user-profile.audit.write"}]'
    )
  })
})
