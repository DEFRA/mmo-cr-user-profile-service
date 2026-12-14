// Seed data for the eight admin roles and their capability mapping (PRD 4.1, 4.2).
// The mapping is data: it is inserted once and operators may change it afterwards.
export const adminRoleSeed = [
  ['service-manager', 'Service Manager', 'available'],
  ['fishing-vessel-licensing', 'Fishing Vessel Licensing', 'available'],
  ['helpline', 'Helpline Team', 'available'],
  ['compliance', 'Compliance / Investigations', 'available'],
  ['other-operations', 'Other Operations Team', 'available'],
  ['fdst', 'FDST', 'available'],
  ['full-ops', 'Full Ops', 'new'],
  ['compliance-with-licensing', 'Compliance with Licensing', 'new']
].map(([key, name, releaseStatus]) => ({ key, name, releaseStatus }))

const all = adminRoleSeed.map(({ key }) => key)
const licensing = ['service-manager', 'fishing-vessel-licensing']
const fullAccess = [...licensing, 'full-ops', 'compliance-with-licensing']

// capability -> role keys granted
const capabilityGrants = {
  'user-profile.users.read': all,
  'user-profile.users.read-contact-details': [
    ...licensing,
    'helpline',
    'compliance',
    'fdst',
    'full-ops',
    'compliance-with-licensing'
  ],
  'user-profile.users.manage': fullAccess,
  'user-profile.users.create': ['fdst'],
  'user-profile.users.deactivate': fullAccess,
  'user-profile.users.amend-limited': ['fdst'],
  'user-profile.users.deactivate-limited': ['fdst'],
  'user-profile.vessel-links.manage': fullAccess,
  'user-profile.vessel-links.manage-skipper': ['fdst'],
  'user-profile.notes.read': all,
  'user-profile.notes.write': [
    ...licensing,
    'helpline',
    'fdst',
    'full-ops',
    'compliance-with-licensing'
  ],
  'user-profile.audit.read': ['service-manager'],
  'user-profile.service-notice.write': ['service-manager'],
  'user-profile.assisted-access.create': [
    'service-manager',
    'helpline',
    'full-ops'
  ],
  'user-profile.staff.manage': ['service-manager'],
  'reference-data.read': all,
  'reference-data.export': [
    'service-manager',
    'compliance',
    'other-operations',
    'fdst',
    'full-ops',
    'compliance-with-licensing'
  ],
  'catch-record.admin.read': all,
  'catch-record.admin.read-history': ['service-manager'],
  'catch-record.admin.read-breakdown': [
    'service-manager',
    'helpline',
    'compliance',
    'other-operations',
    'fdst',
    'full-ops',
    'compliance-with-licensing'
  ],
  'catch-record.admin.note': [
    ...licensing,
    'helpline',
    'fdst',
    'full-ops',
    'compliance-with-licensing'
  ],
  'catch-record.admin.amend': ['service-manager', 'helpline', 'full-ops'],
  'catch-record.admin.export': [
    'service-manager',
    'compliance',
    'other-operations',
    'fdst',
    'full-ops',
    'compliance-with-licensing'
  ]
  // user-profile.audit.write is for service credentials only; never a staff role
}

export const seededAdminRoles = adminRoleSeed.map((role) => ({
  ...role,
  capabilities: Object.entries(capabilityGrants)
    .filter(([, roleKeys]) => roleKeys.includes(role.key))
    .map(([capability]) => capability)
    .sort()
}))
