import { config } from '#/config.js'
import { unionCapabilities } from '#/services/staff/adminRoleService.js'
import { seededAdminRoles } from '#/services/staff/adminRoleSeed.js'

// TEMPORARY integration-test mode (CRAR-561). See docs/adr/0006-temporary-staff-auth-bypass.md.
// Remove this module, the `entra-staff-jwt` strategy and the config key to retire the bypass.

export const staffAuthStrategy = 'entra-staff-jwt'

// Fixed in code: configuration can never widen where the bypass may run
export const staffAuthBypassEnvironments = Object.freeze([
  'local',
  'dev',
  'test'
])

// Symbol key: it cannot be produced by token claims or any request input
export const staffAuthBypassMarker = Symbol('staffAuthBypass')

export const bypassStaffId = 'staff-auth-bypass'
const bypassDisplayName = 'Staff auth bypass (integration test)'

/**
 * True only when the flag is exactly `true` AND the runtime environment is explicitly
 * permitted. Fails closed for production and any unknown or missing environment.
 */
export function isStaffAuthBypassActive({
  enabled = config.get('auth.staffBypassEnabled'),
  environment = config.get('cdpEnvironment')
} = {}) {
  return enabled === true && staffAuthBypassEnvironments.includes(environment)
}

export const bypassCredentials = () => ({
  kind: 'staff',
  subjectId: bypassStaffId,
  [staffAuthBypassMarker]: true
})

export const isBypassCredentials = (credentials) =>
  credentials?.[staffAuthBypassMarker] === true

// Technical stand-in so handlers can attribute actions; it is not an authorisation gate
export const createBypassStaffPrincipal = () => ({
  id: bypassStaffId,
  displayName: bypassDisplayName,
  email: null,
  roleKeys: [],
  roles: [{ key: bypassStaffId, name: bypassDisplayName }],
  capabilities: unionCapabilities(seededAdminRoles)
})
