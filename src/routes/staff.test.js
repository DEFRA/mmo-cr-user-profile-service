import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

describe('#staff routes', () => {
  let server
  let kit
  const managerEmail = 'manager@example.org'

  const call = async (
    method,
    url,
    { as = 'manager', payload, claims } = {}
  ) => {
    const headers = {}
    if (as === 'manager') {
      headers.authorization = await kit.bearer('staff', {
        oid: 'manager-oid',
        email: managerEmail
      })
    } else if (as === 'user') {
      headers.authorization = await kit.bearer('user')
    } else if (as) {
      headers.authorization = await kit.bearer('staff', {
        oid: `${as}-oid`,
        email: `${as}@example.org`,
        ...claims
      })
    }

    return server.inject({ method, url, headers, payload })
  }

  const provision = async (name, roleKeys) => {
    const { result } = await call('POST', '/v1/staff', {
      payload: { email: `${name}@example.org`, displayName: name, roleKeys }
    })
    return result
  }

  beforeAll(async () => {
    process.env.INITIAL_SERVICE_MANAGERS = JSON.stringify([
      { email: managerEmail, displayName: 'Mary Manager' }
    ])
    kit = await createEntraTestKit()
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))
  })

  afterAll(async () => {
    delete process.env.INITIAL_SERVICE_MANAGERS
    await server.stop({ timeout: 1000 })
  })

  describe('seeding', () => {
    test('Should seed the eight roles', async () => {
      expect(await server.db.collection('admin-roles').countDocuments()).toBe(8)
    })

    test('Should not duplicate seeds on repeat', async () => {
      const { seedAdminRoles } =
        await import('#/services/staff/adminRoleService.js')
      const { seedInitialServiceManagers } =
        await import('#/services/staff/staffService.js')

      await seedAdminRoles(server.db)
      await seedInitialServiceManagers(
        server.db,
        JSON.stringify([{ email: managerEmail, displayName: 'Mary Manager' }])
      )

      expect(await server.db.collection('admin-roles').countDocuments()).toBe(8)
      expect(
        await server.db
          .collection('staff')
          .countDocuments({ email: managerEmail })
      ).toBe(1)
    })

    test('Should reject malformed initial service manager config', async () => {
      const { seedInitialServiceManagers } =
        await import('#/services/staff/staffService.js')

      await expect(
        seedInitialServiceManagers(server.db, '{"a":1}')
      ).rejects.toThrow(/array/)
      await expect(
        seedInitialServiceManagers(server.db, '[{"email":1}]')
      ).rejects.toThrow(/email/)
    })
  })

  describe('authentication and authorisation', () => {
    test('Should return 401 without a token', async () => {
      expect((await call('GET', '/v1/staff', { as: null })).statusCode).toBe(
        401
      )
    })

    test('Should return 403 for a user-kind token even with forged role claims', async () => {
      const token = await kit.bearer('user', {
        roles: ['service-manager'],
        capabilities: ['user-profile.staff.manage']
      })
      const { statusCode, result } = await server.inject({
        method: 'GET',
        url: '/v1/staff',
        headers: { authorization: token }
      })

      expect(statusCode).toBe(403)
      expect(result.error.code).toBe('FORBIDDEN')
    })

    test('Should return 403 STAFF_NOT_PROVISIONED for an unprovisioned staff token', async () => {
      const { statusCode, result } = await call('GET', '/v1/staff', {
        as: 'stranger',
        claims: { roles: ['service-manager'] }
      })

      expect(statusCode).toBe(403)
      expect(result.error.code).toBe('STAFF_NOT_PROVISIONED')
    })

    test('Should return 403 when the staff member lacks the capability', async () => {
      await provision('helen', ['helpline'])
      const { statusCode, result } = await call('GET', '/v1/staff', {
        as: 'helen'
      })

      expect(statusCode).toBe(403)
      expect(result.error.code).toBe('INSUFFICIENT_CAPABILITY')
    })

    test('Should enforce 403 before payload validation', async () => {
      const { statusCode } = await call('POST', '/v1/staff', {
        as: 'helen',
        payload: {}
      })

      expect(statusCode).toBe(403)
    })

    test('Should grant the union of capabilities for multiple roles', async () => {
      await provision('multi', ['helpline', 'service-manager'])
      const { statusCode } = await call('GET', '/v1/staff', { as: 'multi' })

      expect(statusCode).toBe(200)
    })
  })

  describe('provisioning', () => {
    test('Should create staff with 201 and Location, and audit it', async () => {
      const response = await call('POST', '/v1/staff', {
        payload: {
          email: ' New.Person@Example.org ',
          displayName: 'New Person',
          roleKeys: ['fdst']
        }
      })

      expect(response.statusCode).toBe(201)
      expect(response.result).toMatchObject({
        email: 'new.person@example.org',
        roleKeys: ['fdst'],
        status: 'active',
        identityLinkedAt: null
      })
      expect(response.headers.location).toBe(`/v1/staff/${response.result.id}`)

      const event = await server.db.collection('audit-events').findOne({
        'action.code': 'STAFF_PROVISIONED',
        'recordReference.id': response.result.id
      })
      expect(event.actor).toMatchObject({
        kind: 'staff',
        displayName: 'Mary Manager',
        role: 'Service Manager'
      })
      expect(JSON.stringify(event)).not.toContain('new.person@example.org')
    })

    test('Should reject a duplicate email with 409', async () => {
      await provision('dupe', ['fdst'])
      const { statusCode, result } = await call('POST', '/v1/staff', {
        payload: {
          email: 'DUPE@example.org',
          displayName: 'Other',
          roleKeys: ['fdst']
        }
      })

      expect(statusCode).toBe(409)
      expect(result.error.code).toBe('ALREADY_IN_USE')
    })

    test('Should reject unknown and duplicate role keys', async () => {
      const unknown = await call('POST', '/v1/staff', {
        payload: {
          email: 'u1@example.org',
          displayName: 'U',
          roleKeys: ['nope']
        }
      })
      const duplicate = await call('POST', '/v1/staff', {
        payload: {
          email: 'u2@example.org',
          displayName: 'U',
          roleKeys: ['fdst', 'fdst']
        }
      })

      expect(unknown.statusCode).toBe(422)
      expect(unknown.result.error.details[0].code).toBe('UNKNOWN_ROLE')
      expect(duplicate.statusCode).toBe(422)
      expect(duplicate.result.error.details[0].code).toBe('DUPLICATE_ROLE')
    })

    test('Should return every validation error with 422', async () => {
      const { statusCode, result } = await call('POST', '/v1/staff', {
        payload: { email: 'bad', roleKeys: [] }
      })

      expect(statusCode).toBe(422)
      expect(result.error.details.map((d) => d.field).sort()).toEqual([
        'displayName',
        'email',
        'roleKeys'
      ])
    })

    test('Should list staff with pagination envelope', async () => {
      const { statusCode, result } = await call('GET', '/v1/staff?pageSize=2')

      expect(statusCode).toBe(200)
      expect(result).toMatchObject({ page: 1, pageSize: 2 })
      expect(result.items).toHaveLength(2)
      expect(result.totalPages).toBeGreaterThanOrEqual(1)
      expect(result.items[0]).not.toHaveProperty('_id')
    })

    test('Should get one staff member and 404 for unknown ids', async () => {
      const created = await provision('findme', ['compliance'])

      expect((await call('GET', `/v1/staff/${created.id}`)).result.id).toBe(
        created.id
      )
      const missing = await call(
        'GET',
        '/v1/staff/00000000-0000-4000-8000-000000000000'
      )
      expect(missing.statusCode).toBe(404)
      expect(missing.result.error.code).toBe('STAFF_NOT_FOUND')
      expect((await call('GET', '/v1/staff/not-a-guid')).statusCode).toBe(422)
    })

    test('Should replace roles and audit the change', async () => {
      const created = await provision('rolechange', ['helpline'])
      const { statusCode, result } = await call(
        'PUT',
        `/v1/staff/${created.id}/roles`,
        { payload: { roleKeys: ['fdst', 'compliance'] } }
      )

      expect(statusCode).toBe(200)
      expect(result.roleKeys).toEqual(['fdst', 'compliance'])
      expect(
        await server.db.collection('audit-events').countDocuments({
          'action.code': 'STAFF_ROLE_CHANGED',
          'recordReference.id': created.id
        })
      ).toBe(1)
    })

    test('Should reject duplicate or unknown roles on replacement', async () => {
      const created = await provision('rolebad', ['helpline'])

      expect(
        (
          await call('PUT', `/v1/staff/${created.id}/roles`, {
            payload: { roleKeys: ['fdst', 'fdst'] }
          })
        ).statusCode
      ).toBe(422)
      expect(
        (
          await call('PUT', `/v1/staff/${created.id}/roles`, {
            payload: { roleKeys: ['x'] }
          })
        ).statusCode
      ).toBe(422)
    })

    test('Should prevent self role change and self deactivation', async () => {
      const manager = await server.db
        .collection('staff')
        .findOne({ email: managerEmail })

      for (const [method, path, payload] of [
        ['PUT', `/v1/staff/${manager.id}/roles`, { roleKeys: ['helpline'] }],
        ['POST', `/v1/staff/${manager.id}/deactivation`, undefined]
      ]) {
        const { statusCode, result } = await call(method, path, { payload })

        expect(statusCode).toBe(409)
        expect(result.error.code).toBe('SELF_CHANGE_NOT_ALLOWED')
      }
    })

    test('Should deactivate and reactivate, blocking deactivated staff', async () => {
      const created = await provision('toggle', ['service-manager'])
      expect(
        (await call('GET', '/v1/staff', { as: 'toggle' })).statusCode
      ).toBe(200)

      const off = await call('POST', `/v1/staff/${created.id}/deactivation`)
      expect(off.statusCode).toBe(200)
      expect(off.result.status).toBe('deactivated')

      const blocked = await call('GET', '/v1/staff', { as: 'toggle' })
      expect(blocked.statusCode).toBe(403)
      expect(blocked.result.error.code).toBe('STAFF_DEACTIVATED')

      expect(
        (await call('POST', `/v1/staff/${created.id}/deactivation`)).statusCode
      ).toBe(409)

      const on = await call('POST', `/v1/staff/${created.id}/reactivation`)
      expect(on.result.status).toBe('active')
      expect(
        (await call('GET', '/v1/staff', { as: 'toggle' })).statusCode
      ).toBe(200)
      expect(
        (await call('POST', `/v1/staff/${created.id}/reactivation`)).statusCode
      ).toBe(409)
    })

    test('Should return 404 for lifecycle changes on unknown staff', async () => {
      const id = '00000000-0000-4000-8000-000000000001'

      expect(
        (await call('POST', `/v1/staff/${id}/deactivation`)).statusCode
      ).toBe(404)
      expect(
        (
          await call('PUT', `/v1/staff/${id}/roles`, {
            payload: { roleKeys: ['fdst'] }
          })
        ).statusCode
      ).toBe(404)
    })

    test('Should link the subject id on first sign-in and then match by subject', async () => {
      const created = await provision('linker', ['service-manager'])
      expect(created.identityLinkedAt).toBeNull()

      await call('GET', '/v1/staff', { as: 'linker' })
      const stored = await server.db
        .collection('staff')
        .findOne({ id: created.id })
      expect(stored.identity.subjectId).toBe('linker-oid')

      // Different email, same subject: still resolved by subject id
      const { statusCode } = await call('GET', '/v1/staff', {
        as: 'linker',
        claims: { email: 'changed@example.org' }
      })
      expect(statusCode).toBe(200)
    })
  })
})
