import {
  adminRoleSeed,
  seededAdminRoles
} from '#/services/staff/adminRoleSeed.js'
import { unionCapabilities } from '#/services/staff/adminRoleService.js'

const capabilitiesOf = (key) =>
  seededAdminRoles.find((role) => role.key === key).capabilities

describe('#adminRoleSeed', () => {
  test('Should define the eight roles with release status', () => {
    expect(adminRoleSeed).toHaveLength(8)
    expect(
      adminRoleSeed.filter(({ releaseStatus }) => releaseStatus === 'new')
    ).toHaveLength(2)
  })

  test('Should never grant audit.write to a staff role', () => {
    for (const role of seededAdminRoles) {
      expect(role.capabilities).not.toContain('user-profile.audit.write')
    }
  })

  test('Should map capabilities per the PRD matrix', () => {
    expect(capabilitiesOf('helpline')).toEqual(
      expect.arrayContaining([
        'catch-record.admin.amend',
        'user-profile.assisted-access.create'
      ])
    )
    expect(capabilitiesOf('helpline')).not.toContain('user-profile.audit.read')
    expect(capabilitiesOf('service-manager')).toContain(
      'user-profile.staff.manage'
    )
    expect(capabilitiesOf('fdst')).toEqual(
      expect.arrayContaining([
        'user-profile.users.create',
        'user-profile.vessel-links.manage-skipper'
      ])
    )
    expect(capabilitiesOf('fdst')).not.toContain('user-profile.users.manage')
    expect(capabilitiesOf('other-operations')).not.toContain(
      'user-profile.users.read-contact-details'
    )
  })

  test('Should deduplicate the union of capabilities across roles', () => {
    const union = unionCapabilities([
      { capabilities: ['a', 'b'] },
      { capabilities: ['b', 'c'] }
    ])

    expect(union).toEqual(['a', 'b', 'c'])
  })
})
