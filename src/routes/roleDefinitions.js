import { roleLookupAuth } from '#/plugins/auth.js'
import { getRoleDefinitionsForService } from '#/services/roleDefinitions/roleDefinitionService.js'

// Service-specific role-to-capability definitions endpoint. Requires a valid JWT only (PRD F-A.6);
// serviceId is an opaque exact-match lookup value. An empty roles array means
// no role grants a capability for that service — not unrestricted access.
export const roleDefinitions = {
  method: 'GET',
  path: '/roles-definitions/services/{serviceId}',
  options: { auth: roleLookupAuth() },
  handler: (request, h) => {
    const { serviceId } = request.params
    const { schemaVersion, definitionsVersion, updatedAt, roles } =
      getRoleDefinitionsForService(serviceId)

    return h.response({
      schemaVersion,
      definitionsVersion,
      serviceId,
      updatedAt,
      roles
    })
  }
}
