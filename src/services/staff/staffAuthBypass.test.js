import convict from 'convict'

import {
  bypassCredentials,
  createBypassStaffPrincipal,
  isBypassCredentials,
  isStaffAuthBypassActive
} from '#/services/staff/staffAuthBypass.js'
import { seededAdminRoles } from '#/services/staff/adminRoleSeed.js'
import { convictStrictBoolean } from '#/common/helpers/convict/strict-boolean.js'

describe('#isStaffAuthBypassActive', () => {
  test.each(['local', 'dev', 'test'])(
    'Should be active in the permitted environment %s when enabled',
    (environment) => {
      expect(isStaffAuthBypassActive({ enabled: true, environment })).toBe(true)
    }
  )

  test.each(['prod', 'ext-test', 'perf-test', 'infra-dev', 'management', 'x'])(
    'Should refuse to activate in %s even when enabled',
    (environment) => {
      expect(isStaffAuthBypassActive({ enabled: true, environment })).toBe(
        false
      )
    }
  )

  test.each([false, undefined, null, 'true', 1])(
    'Should not activate for the non-true flag value %s',
    (enabled) => {
      expect(isStaffAuthBypassActive({ enabled, environment: 'local' })).toBe(
        false
      )
    }
  )
})

describe('#bypass principal', () => {
  test('Should hold every capability any seeded admin role grants', () => {
    const everyCapability = new Set(
      seededAdminRoles.flatMap((role) => role.capabilities)
    )
    const { capabilities, id } = createBypassStaffPrincipal()

    expect(new Set(capabilities)).toEqual(everyCapability)
    expect(capabilities).not.toContain('user-profile.audit.write')
    expect(id).toBe('staff-auth-bypass')
  })

  test('Should mark bypass credentials with a key that JSON claims cannot carry', () => {
    expect(isBypassCredentials(bypassCredentials())).toBe(true)
    expect(
      isBypassCredentials(
        JSON.parse('{"kind":"staff","subjectId":"x","bypass":true}')
      )
    ).toBe(false)
  })
})

describe('#strict-boolean convict format', () => {
  const build = (value) => {
    convict.addFormat(convictStrictBoolean)
    return convict({
      flag: { format: 'strict-boolean', default: false, env: 'STRICT_FLAG' }
    }).load({ flag: value })
  }

  test.each([
    ['true', true],
    [' TRUE ', true],
    ['false', false],
    [true, true]
  ])('Should accept %j as %s', (input, expected) => {
    const schema = build(input)

    schema.validate()
    expect(schema.get('flag')).toBe(expected)
  })

  test.each(['yes', '1', 'on', 'tru', ''])(
    'Should reject the malformed value %j so startup fails closed',
    (input) => {
      expect(() => build(input).validate()).toThrow(/true.*false/)
    }
  )
})
