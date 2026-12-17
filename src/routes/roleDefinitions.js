import { roleLookupAuth } from '#/plugins/auth.js'
import { getRoleDefinitionsForService } from '#/services/roleDefinitions/roleDefinitionService.js'
import { logFailure } from '#/common/helpers/logging/log-failure.js'
import { logDebug } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'ROLE-DEFINITIONS-API'
const LOG_ENTITY = 'ROLE-DEFINITIONS'

// Service-specific role-to-capability definitions endpoint. Requires a valid JWT only (PRD F-A.6);
// serviceId is an opaque exact-match lookup value. An empty roles array means
// no role grants a capability for that service — not unrestricted access.
export const roleDefinitions = {
  method: 'GET',
  path: '/roles-definitions/services/{serviceId}',
  options: { auth: roleLookupAuth() },
  handler: (request, h) => {
    try {
      const { serviceId } = request.params
      const { schemaVersion, definitionsVersion, updatedAt, roles } =
        getRoleDefinitionsForService(serviceId)

      logDebug({
        journey: LOG_JOURNEY,
        entity: LOG_ENTITY,
        fn: 'roleDefinitionsHandler',
        message: 'SUCCESS',
        data: { roleCount: roles.length },
        logger: request.logger
      })
      return h.response({
        schemaVersion,
        definitionsVersion,
        serviceId,
        updatedAt,
        roles
      })
    } catch (error) {
      logFailure({
        journey: LOG_JOURNEY,
        entity: LOG_ENTITY,
        fn: 'roleDefinitionsHandler',
        message: 'FAILURE',
        error,
        logger: request.logger
      })
      throw error
    }
  }
}
