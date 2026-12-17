import Boom from '@hapi/boom'

import { getRolesForUser } from '#/services/userRoles/userRoleService.js'
import { lookupStaffBySubject } from '#/services/staff/staffService.js'
import { findUserBySubject } from '#/services/users/userService.js'
import {
  catchRecordRoleNames,
  findLinksForUser
} from '#/services/vesselLinks/vesselLinkService.js'
import { logFailure } from '#/common/helpers/logging/log-failure.js'
import { logDebug } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'ROLE-LOOKUP'
const LOG_ENTITY = 'ROLE-ASSIGNMENTS'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

// Non-empty vessel placeholder for staff roles; ignored when mapping capabilities
export const staffVesselPlaceholder = 'admin'

/**
 * Existing user-roles lookup, extended to resolve staff principals.
 * Mock/user assignments keep their exact existing response. When the
 * identifier is not a known user but is a provisioned staff subject, the
 * response additionally carries principal details and the combined capability
 * list. Unknown identifiers still yield an empty role list.
 */
async function resolvePrincipalRoles(db, entraObjectId) {
  const { schemaVersion, definitionsVersion, roles } =
    getRolesForUser(entraObjectId)
  const base = { schemaVersion, definitionsVersion, userId: entraObjectId }

  if (roles.length > 0) {
    return { ...base, roles }
  }

  let staff
  let user = null
  let links = []
  try {
    staff = await lookupStaffBySubject(db, entraObjectId)
    user = staff ? null : await findUserBySubject(db, entraObjectId)
    if (user && user.status !== 'deactivated') {
      links = await findLinksForUser(db, user.id)
    }
  } catch {
    throw Boom.serverUnavailable('Role lookup is temporarily unavailable')
  }

  if (user) {
    return {
      ...base,
      roles: links
        .map((link) => `${link.vesselId}--${catchRecordRoleNames[link.role]}`)
        .sort((a, b) => a.localeCompare(b)),
      ...toUserPrincipal(user, links)
    }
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

export async function lookupRolesForPrincipal(db, entraObjectId) {
  try {
    const result = await resolvePrincipalRoles(db, entraObjectId)
    logDebug({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'lookupRolesForPrincipal',
      message: SUCCESS,
      data: { roleCount: result.roles.length, kind: result.kind ?? 'mock' }
    })
    return result
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'lookupRolesForPrincipal',
      message: FAILURE,
      error
    })
    throw error
  }
}

// Deactivated users have no capabilities and no vessel links (PRD U-12.3)
function toUserPrincipal(user, links) {
  return {
    principalId: user.id,
    kind: 'user',
    displayName: user.fullName,
    status: user.status,
    capabilities: [],
    vesselLinks: links.map(({ vesselId, role }) => ({ vesselId, role }))
  }
}
