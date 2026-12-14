import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

describe('#staff identity and role lookup', () => {
  let server
  let kit

  const get = async (url, kind, claims) =>
    server.inject({
      method: 'GET',
      url,
      headers: kind ? { authorization: await kit.bearer(kind, claims) } : {}
    })

  const insertStaff = (name, roleKeys, extra = {}) =>
    server.db.collection('staff').insertOne({
      id: `id-${name}`,
      displayName: name,
      email: `${name}@example.org`,
      roleKeys,
      status: 'active',
      identity: { subjectId: `${name}-oid`, linkedAt: new Date() },
      createdAt: new Date(),
      updatedAt: new Date(),
      ...extra
    })

  beforeAll(async () => {
    kit = await createEntraTestKit()
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))

    await insertStaff('helen', ['helpline'])
    await insertStaff('sam', ['service-manager'])
    await insertStaff('multi', ['helpline', 'fdst'])
    await insertStaff('gone', ['service-manager'], { status: 'deactivated' })
  })

  afterAll(async () => {
    await server.stop({ timeout: 1000 })
  })

  describe('GET /v1/staff/me', () => {
    test('Should return profile, roles and capabilities for a Helpline member (AC-1.1)', async () => {
      const { statusCode, result } = await get('/v1/staff/me', 'staff', {
        oid: 'helen-oid'
      })

      expect(statusCode).toBe(200)
      expect(result).toMatchObject({
        id: 'id-helen',
        displayName: 'helen',
        email: 'helen@example.org',
        roles: [{ key: 'helpline', name: 'Helpline Team' }]
      })
      expect(result.capabilities).toEqual(
        expect.arrayContaining([
          'catch-record.admin.amend',
          'user-profile.assisted-access.create'
        ])
      )
      expect(result.capabilities).not.toContain('user-profile.audit.read')
    })

    test('Should return the deduplicated union for multiple roles', async () => {
      const { result } = await get('/v1/staff/me', 'staff', {
        oid: 'multi-oid'
      })

      expect(result.roles.map((r) => r.key)).toEqual(['fdst', 'helpline'])
      expect(new Set(result.capabilities).size).toBe(result.capabilities.length)
      expect(result.capabilities).toEqual(
        expect.arrayContaining([
          'user-profile.users.create',
          'user-profile.assisted-access.create'
        ])
      )
    })

    test('Should return 403 STAFF_NOT_PROVISIONED for an unprovisioned token (AC-1.2)', async () => {
      const { statusCode, result } = await get('/v1/staff/me', 'staff', {
        oid: 'nobody'
      })

      expect(statusCode).toBe(403)
      expect(result.error.code).toBe('STAFF_NOT_PROVISIONED')
    })

    test('Should return 403 STAFF_DEACTIVATED for a deactivated member', async () => {
      const { statusCode, result } = await get('/v1/staff/me', 'staff', {
        oid: 'gone-oid'
      })

      expect(statusCode).toBe(403)
      expect(result.error.code).toBe('STAFF_DEACTIVATED')
    })

    test('Should reject user-kind and unauthenticated callers', async () => {
      expect((await get('/v1/staff/me', 'user')).statusCode).toBe(403)
      expect((await get('/v1/staff/me')).statusCode).toBe(401)
      expect((await get('/v1/admin-roles', 'user')).statusCode).toBe(403)
    })
  })

  describe('GET /v1/admin-roles', () => {
    test('Should list roles without capabilities for ordinary staff', async () => {
      const { statusCode, result } = await get('/v1/admin-roles', 'staff', {
        oid: 'helen-oid'
      })

      expect(statusCode).toBe(200)
      expect(result.items).toHaveLength(8)
      expect(result.items[0]).toEqual({
        key: expect.any(String),
        name: expect.any(String),
        releaseStatus: expect.stringMatching(/^(available|new)$/)
      })
    })

    test('Should include capabilities for staff.manage holders', async () => {
      const { result } = await get('/v1/admin-roles', 'staff', {
        oid: 'sam-oid'
      })

      expect(result.items.every((r) => Array.isArray(r.capabilities))).toBe(
        true
      )
    })
  })

  describe('existing role lookup', () => {
    test('Should resolve a staff subject with all roles and capabilities (AC-12.2)', async () => {
      const { statusCode, result } = await get('/users/multi-oid/roles', 'user')

      expect(statusCode).toBe(200)
      expect(result).toMatchObject({
        schemaVersion: '1.0',
        userId: 'multi-oid',
        roles: ['admin--FDST', 'admin--Helpline Team'],
        principalId: 'id-multi',
        kind: 'staff',
        displayName: 'multi',
        status: 'active'
      })
      expect(result.capabilities).toContain('user-profile.users.create')
    })

    test('Should return no roles or capabilities for a deactivated staff subject', async () => {
      const { result } = await get('/users/gone-oid/roles', 'user')

      expect(result.roles).toEqual([])
      expect(result.capabilities).toEqual([])
      expect(result.status).toBe('deactivated')
    })

    test('Should keep the exact existing shape for unknown identifiers', async () => {
      const { result } = await get('/users/unknown-id/roles', 'staff', {
        oid: 'nobody'
      })

      expect(result).toEqual({
        schemaVersion: '1.0',
        definitionsVersion: '1',
        userId: 'unknown-id',
        roles: []
      })
    })

    test('Should answer 503 when the staff lookup is unavailable', async () => {
      const spy = vi
        .spyOn(server.db, 'collection')
        .mockImplementationOnce(() => {
          throw new Error('db down')
        })

      const { statusCode } = await get('/users/x-oid/roles', 'user')
      spy.mockRestore()

      expect(statusCode).toBe(503)
    })

    test('Should answer lookups within the PRD latency target (p95 <= 50 ms)', async () => {
      const timings = []
      const token = await kit.bearer('user')

      for (let i = 0; i < 40; i++) {
        const start = performance.now()
        await server.inject({
          method: 'GET',
          url: '/users/sam-oid/roles',
          headers: { authorization: token }
        })
        timings.push(performance.now() - start)
      }
      timings.sort((a, b) => a - b)

      expect(timings[Math.floor(timings.length * 0.95)]).toBeLessThanOrEqual(50)
    })
  })
})
