import Boom from '@hapi/boom'

import { getRolesForUser } from '#/services/userRoles/userRoleService.js'
import { lookupStaffBySubject } from '#/services/staff/staffService.js'

// Non-empty vessel placeholder for staff roles; ignored when mapping capabilities
export const staffVesselPlaceholder = 'admin'

/**
 * Existing user-roles lookup, extended to resolve staff principals.
 * Mock/user assignments keep their exact existing response. When the
 * identifier is not a known user but is a provisioned staff subject, the
 * response additionally carries principal details and the combined capability
 * list. Unknown identifiers still yield an empty role list.
 */
export async function lookupRolesForPrincipal(db, entraObjectId) {
  const { schemaVersion, definitionsVersion, roles } =
    getRolesForUser(entraObjectId)
  const base = { schemaVersion, definitionsVersion, userId: entraObjectId }

  if (roles.length > 0) {
    return { ...base, roles }
  }

  let staff
  try {
    staff = await lookupStaffBySubject(db, entraObjectId)
  } catch {
    throw Boom.serverUnavailable('Role lookup is temporarily unavailable')
  }

  if (!staff) {
    return { ...base, roles }
  }

  return {
    ...base,
    roles: staff.roles
      .map((role) => `${staffVesselPlaceholder}--${role.name}`)
      .sort((a, b) => a.localeCompare(b)),
    principalId: staff.id,
    kind: 'staff',
    displayName: staff.displayName,
    status: staff.status,
    capabilities: staff.capabilities
  }
}
