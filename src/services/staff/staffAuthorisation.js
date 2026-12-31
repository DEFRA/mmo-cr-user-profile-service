import { apiError } from '#/common/helpers/api-error.js'
import { HTTP_FORBIDDEN } from '#/common/constants/http-status.js'
import { resolveStaffPrincipal } from '#/services/staff/staffService.js'
import {
  createBypassStaffPrincipal,
  isBypassCredentials,
  isStaffAuthBypassActive,
  staffAuthStrategy
} from '#/services/staff/staffAuthBypass.js'
import { logDebug, logWarn } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'AUTHORIZATION'
const LOG_ENTITY = 'STAFF-CAPABILITY'

const deny = (request, reason) =>
  logWarn({
    journey: LOG_JOURNEY,
    entity: LOG_ENTITY,
    fn: 'requireStaffCapability',
    message: 'DENIED',
    data: { reason, statusCode: HTTP_FORBIDDEN },
    logger: request.logger
  })

/**
 * Route `onPostAuth` extension requiring a verified staff token, a locally
 * provisioned active staff member and the named capability. Runs before payload
 * validation so unauthorised callers always get 403. Do not use `kind` alone
 * as a substitute for a capability check.
 */
export function requireStaffCapability(capability = null) {
  const accepted = [capability].flat().filter(Boolean)

  return {
    method: async (request, h) => {
      // TEMPORARY (CRAR-561): only the staff-only strategy can issue bypass credentials, and
      // the bypass must still be active, so external routes can never reach this branch.
      if (
        request.auth.strategy === staffAuthStrategy &&
        isBypassCredentials(request.auth.credentials) &&
        isStaffAuthBypassActive()
      ) {
        request.app.staff = createBypassStaffPrincipal()
        return h.continue
      }

      const { kind, subjectId, email } = request.auth.credentials

      if (kind !== 'staff') {
        deny(request, 'STAFF_CREDENTIAL_REQUIRED')
        throw apiError(HTTP_FORBIDDEN, 'FORBIDDEN', 'Staff access is required')
      }

      const staff = await resolveStaffPrincipal(request.db, {
        subjectId,
        email
      })

      // No capability means any provisioned, active staff member; a list means any one of them
      if (
        accepted.length > 0 &&
        !accepted.some((name) => staff.capabilities.includes(name))
      ) {
        deny(request, 'CAPABILITY_NOT_GRANTED')
        throw apiError(
          HTTP_FORBIDDEN,
          'INSUFFICIENT_CAPABILITY',
          'The staff member does not have the required capability'
        )
      }

      request.app.staff = staff
      logDebug({
        journey: LOG_JOURNEY,
        entity: LOG_ENTITY,
        fn: 'requireStaffCapability',
        message: 'SUCCESS',
        logger: request.logger
      })
      return h.continue
    }
  }
}
