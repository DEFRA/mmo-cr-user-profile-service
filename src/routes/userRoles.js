import { roleLookupAuth } from '#/plugins/auth.js'
import { lookupRolesForPrincipal } from '#/services/userRoles/roleLookupService.js'
import { logError, logInfo } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'ROLE-ASSIGNMENTS-API'
const LOG_ENTITY = 'ROLE-ASSIGNMENTS'

// Direct mock user-role inspection endpoint. Requires a valid JWT only (PRD F-A.6); the path
// parameter is an opaque lookup value, not a validated Entra object ID.
export const userRoles = {
  method: 'GET',
  path: '/users/{entraObjectId}/roles',
  options: { auth: roleLookupAuth() },
  handler: async (request, h) => {
    try {
      const { entraObjectId } = request.params
      const result = await lookupRolesForPrincipal(request.db, entraObjectId)

      logInfo({
        journey: LOG_JOURNEY,
        entity: LOG_ENTITY,
        fn: 'roleAssignmentsHandler',
        message: 'SUCCESS',
        data: { roleCount: result.roles.length },
        logger: request.logger
      })
      return h.response(result)
    } catch (error) {
      logError({
        journey: LOG_JOURNEY,
        entity: LOG_ENTITY,
        fn: 'roleAssignmentsHandler',
        message: 'FAILURE',
        error,
        logger: request.logger
      })
      throw error
    }
  }
}
