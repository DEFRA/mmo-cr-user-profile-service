import { apiError } from '#/common/helpers/api-error.js'
import { HTTP_FORBIDDEN } from '#/common/constants/http-status.js'
import { logDebug, logWarn } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'AUTHORIZATION'
const LOG_ENTITY = 'SERVICE-CREDENTIAL'

export const serviceCapabilities = {
  auditWrite: 'user-profile.audit.write',
  assistedAccessRead: 'user-profile.assisted-access.read'
}

// Every allow-listed service app holds the service-only capabilities
const grantedToServices = new Set(Object.values(serviceCapabilities))

/**
 * Route `onPostAuth` extension requiring an allow-listed service principal
 * (never a staff or end-user token) that holds the named capability.
 */
export function requireServiceCapability(capability) {
  return {
    method: (request, h) => {
      const { kind } = request.auth.credentials

      if (kind !== 'service' || !grantedToServices.has(capability)) {
        logWarn({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'requireServiceCapability',
          message: 'DENIED',
          data: {
            reason: 'SERVICE_CREDENTIAL_REQUIRED',
            capability,
            statusCode: HTTP_FORBIDDEN
          },
          logger: request.logger
        })
        throw apiError(
          HTTP_FORBIDDEN,
          'FORBIDDEN',
          'Service credentials are required'
        )
      }

      logDebug({
        journey: LOG_JOURNEY,
        entity: LOG_ENTITY,
        fn: 'requireServiceCapability',
        message: 'SUCCESS',
        data: { capability },
        logger: request.logger
      })
      return h.continue
    }
  }
}
