import { apiError } from '#/common/helpers/api-error.js'
import { HTTP_FORBIDDEN } from '#/common/constants/http-status.js'
import { resolveStaffPrincipal } from '#/services/staff/staffService.js'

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
      const { kind, subjectId, email } = request.auth.credentials

      if (kind !== 'staff') {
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
        throw apiError(
          HTTP_FORBIDDEN,
          'INSUFFICIENT_CAPABILITY',
          'The staff member does not have the required capability'
        )
      }

      request.app.staff = staff
      return h.continue
    }
  }
}
