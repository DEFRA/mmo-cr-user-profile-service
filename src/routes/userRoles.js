import { authStrategy } from '#/plugins/auth.js'
import { lookupRolesForPrincipal } from '#/services/userRoles/roleLookupService.js'

// Direct mock user-role inspection endpoint. Requires a valid JWT only (PRD F-A.6); the path
// parameter is an opaque lookup value, not a validated Entra object ID.
export const userRoles = {
  method: 'GET',
  path: '/users/{entraObjectId}/roles',
  options: { auth: authStrategy },
  handler: async (request, h) => {
    const { entraObjectId } = request.params

    return h.response(await lookupRolesForPrincipal(request.db, entraObjectId))
  }
}
