import { logInfo } from '#/common/helpers/logging/trace-log.js'

/**
 * Port for sending invitation emails. The platform-approved provider is not yet
 * selected, so the shipped implementations never send real email:
 * - "none" fails closed so an invitation is recorded as failed, never as sent;
 * - "log" records only that a send was requested (no recipient, no token).
 * Implementations receive the one-time token and must never log it.
 */
export function createInvitationNotifier(provider, logger) {
  if (provider === 'log') {
    return {
      send: async () => {
        logInfo({
          journey: 'INVITATION',
          entity: 'NOTIFIER',
          fn: 'send',
          message: 'REQUESTED',
          data: { provider: 'log' },
          logger
        })
      }
    }
  }

  return {
    send: async () => {
      throw new Error('No invitation notification provider is configured')
    }
  }
}
