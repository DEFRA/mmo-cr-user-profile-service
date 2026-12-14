import { apiError } from '#/common/helpers/api-error.js'
import { HTTP_FORBIDDEN } from '#/common/constants/http-status.js'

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
        throw apiError(
          HTTP_FORBIDDEN,
          'FORBIDDEN',
          'Service credentials are required'
        )
      }

      return h.continue
    }
  }
}
