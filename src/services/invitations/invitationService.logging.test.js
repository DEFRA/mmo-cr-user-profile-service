const mocks = vi.hoisted(() => ({
  logInfo: vi.fn(),
  logFailure: vi.fn(),
  recordAuditEvent: vi.fn()
}))

vi.mock('#/common/helpers/logging/trace-log.js', () => ({
  logInfo: mocks.logInfo,
  logError: vi.fn(),
  logWarn: vi.fn(),
  logDebug: vi.fn()
}))
vi.mock('#/common/helpers/logging/log-failure.js', () => ({
  logFailure: mocks.logFailure
}))
vi.mock('#/services/audit/auditWriter.js', () => ({
  recordAuditEvent: mocks.recordAuditEvent
}))

const { issueInvitation } = await import('./invitationService.js')

const user = { id: 'u1', fullName: 'Jane Doe', email: 'jane@example.org' }
const logger = { id: 'request-logger' }

const makeDb = (findOneAndUpdate) => ({
  collection: () => ({
    updateMany: vi.fn().mockResolvedValue({}),
    insertOne: vi.fn().mockResolvedValue({}),
    updateOne: vi.fn().mockResolvedValue({}),
    findOneAndUpdate
  })
})

const contextWith = (send) => ({
  notifier: { send },
  expiryDays: 7,
  actor: { id: 'a1' },
  logger
})

describe('#issueInvitation logging', () => {
  beforeEach(() => vi.clearAllMocks())

  test('logs SUCCESS with the request logger when the invitation is sent', async () => {
    const sent = { ...user, invitation: { status: 'sent' } }
    const db = makeDb(vi.fn().mockResolvedValue(sent))

    await expect(
      issueInvitation(db, contextWith(vi.fn().mockResolvedValue()), user)
    ).resolves.toBe(sent)

    expect(mocks.logInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        fn: 'issueInvitation',
        message: 'SUCCESS',
        logger
      })
    )
  })

  test('does not log SUCCESS when sending failed, and logs the send failure once', async () => {
    const sendError = new Error('smtp down')
    const failed = { ...user, invitation: { status: 'failed' } }
    const db = makeDb(vi.fn().mockResolvedValue(failed))

    await expect(
      issueInvitation(
        db,
        contextWith(vi.fn().mockRejectedValue(sendError)),
        user
      )
    ).resolves.toBe(failed)

    expect(mocks.logInfo).not.toHaveBeenCalled()
    expect(mocks.logFailure).toHaveBeenCalledTimes(1)
    expect(mocks.logFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        fn: 'issueInvitation',
        message: 'SEND-FAILED',
        error: sendError,
        logger
      })
    )
  })

  test('logs FAILURE with the request logger and rethrows', async () => {
    const failure = new Error('db down')
    const db = makeDb(vi.fn())
    db.collection = () => ({
      updateMany: vi.fn().mockRejectedValue(failure)
    })

    await expect(issueInvitation(db, contextWith(vi.fn()), user)).rejects.toBe(
      failure
    )

    expect(mocks.logFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        fn: 'issueInvitation',
        message: 'FAILURE',
        error: failure,
        logger
      })
    )
  })
})
