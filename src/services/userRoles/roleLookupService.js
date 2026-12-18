import Boom from '@hapi/boom'

import { findUserById } from '#/services/users/userService.js'
import { logFailure } from '#/common/helpers/logging/log-failure.js'
import { logDebug } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'ROLE-LOOKUP'
const LOG_ENTITY = 'ROLE-ASSIGNMENTS'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

// Contract version markers returned by the roles endpoint
const schemaVersion = '1.0'
const definitionsVersion = '1'

const toRoleName = ({ id, role }) => `${id}--${role}`

/**
 * Builds the roles response from the stored user. Roles are the vessel-scoped
 * `<vesselId>--<Role>` values held in `userVessels`; a user without vessels,
 * an unknown user or a deactivated user has none. No default role is assigned.
 */
function toRolesResponse(entraObjectId, user) {
  const base = { schemaVersion, definitionsVersion, userId: entraObjectId }

  if (!user) {
    return { ...base, roles: [] }
  }

  const userVessels =
    user.status === 'deactivated' ? [] : (user.userVessels ?? [])

  return {
    ...base,
    roles: userVessels.map(toRoleName).sort((a, b) => a.localeCompare(b)),
    principalId: user.id,
    kind: 'user',
    displayName: user.fullName,
    status: user.status,
    capabilities: [],
    vesselLinks: userVessels.map(({ id, role }) => ({ vesselId: id, role }))
  }
}

/**
 * Resolves the roles of the user whose `id` matches the path value.
 * Unknown identifiers still yield an empty role list.
 */
export async function lookupRolesForPrincipal(db, entraObjectId) {
  try {
    let user
    try {
      user = await findUserById(db, entraObjectId)
    } catch {
      throw Boom.serverUnavailable('Role lookup is temporarily unavailable')
    }

    const result = toRolesResponse(entraObjectId, user)
    logDebug({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'lookupRolesForPrincipal',
      message: SUCCESS,
      data: { roleCount: result.roles.length, kind: result.kind ?? 'unknown' }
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
