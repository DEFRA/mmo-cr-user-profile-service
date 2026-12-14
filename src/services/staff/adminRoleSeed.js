// Seed data for the eight admin roles and their capability mapping (PRD 4.1, 4.2).
// The mapping is data: it is inserted once and operators may change it afterwards.
const SERVICE_MANAGER = 'service-manager'
const LICENSING = 'fishing-vessel-licensing'
const HELPLINE = 'helpline'
const COMPLIANCE = 'compliance'
const OTHER_OPS = 'other-operations'
const FDST = 'fdst'
const FULL_OPS = 'full-ops'
const COMPLIANCE_LICENSING = 'compliance-with-licensing'
const AVAILABLE = 'available'
const NEW = 'new'

export const adminRoleSeed = [
  [SERVICE_MANAGER, 'Service Manager', AVAILABLE],
  [LICENSING, 'Fishing Vessel Licensing', AVAILABLE],
  [HELPLINE, 'Helpline Team', AVAILABLE],
  [COMPLIANCE, 'Compliance / Investigations', AVAILABLE],
  [OTHER_OPS, 'Other Operations Team', AVAILABLE],
  [FDST, 'FDST', AVAILABLE],
  [FULL_OPS, 'Full Ops', NEW],
  [COMPLIANCE_LICENSING, 'Compliance with Licensing', NEW]
].map(([key, name, releaseStatus]) => ({ key, name, releaseStatus }))

const all = adminRoleSeed.map(({ key }) => key)
const licensing = [SERVICE_MANAGER, LICENSING]
const fullAccess = [...licensing, FULL_OPS, COMPLIANCE_LICENSING]

// capability -> role keys granted
const capabilityGrants = {
  'user-profile.users.read': all,
  'user-profile.users.read-contact-details': [
    ...licensing,
    HELPLINE,
    COMPLIANCE,
    FDST,
    FULL_OPS,
    COMPLIANCE_LICENSING
  ],
  'user-profile.users.manage': fullAccess,
  'user-profile.users.create': [FDST],
  'user-profile.users.deactivate': fullAccess,
  'user-profile.users.amend-limited': [FDST],
  'user-profile.users.deactivate-limited': [FDST],
  'user-profile.vessel-links.manage': fullAccess,
  'user-profile.vessel-links.manage-skipper': [FDST],
  'user-profile.notes.read': all,
  'user-profile.notes.write': [
    ...licensing,
    HELPLINE,
    FDST,
    FULL_OPS,
    COMPLIANCE_LICENSING
  ],
  'user-profile.audit.read': [SERVICE_MANAGER],
  'user-profile.service-notice.write': [SERVICE_MANAGER],
  'user-profile.assisted-access.create': [SERVICE_MANAGER, HELPLINE, FULL_OPS],
  'user-profile.staff.manage': [SERVICE_MANAGER],
  'reference-data.read': all,
  'reference-data.export': [
    SERVICE_MANAGER,
    COMPLIANCE,
    OTHER_OPS,
    FDST,
    FULL_OPS,
    COMPLIANCE_LICENSING
  ],
  'catch-record.admin.read': all,
  'catch-record.admin.read-history': [SERVICE_MANAGER],
  'catch-record.admin.read-breakdown': [
    SERVICE_MANAGER,
    HELPLINE,
    COMPLIANCE,
    OTHER_OPS,
    FDST,
    FULL_OPS,
    COMPLIANCE_LICENSING
  ],
  'catch-record.admin.note': [
    ...licensing,
    HELPLINE,
    FDST,
    FULL_OPS,
    COMPLIANCE_LICENSING
  ],
  'catch-record.admin.amend': [SERVICE_MANAGER, HELPLINE, FULL_OPS],
  'catch-record.admin.export': [
    SERVICE_MANAGER,
    COMPLIANCE,
    OTHER_OPS,
    FDST,
    FULL_OPS,
    COMPLIANCE_LICENSING
  ]
  // user-profile.audit.write is for service credentials only; never a staff role
}

export const seededAdminRoles = adminRoleSeed.map((role) => ({
  ...role,
  capabilities: Object.entries(capabilityGrants)
    .filter(([, roleKeys]) => roleKeys.includes(role.key))
    .map(([capability]) => capability)
    .sort((a, b) => a.localeCompare(b))
}))
