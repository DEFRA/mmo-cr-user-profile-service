import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

const managerEmail = 'manager@example.org'
const validBody = (overrides = {}) => ({
  fullName: 'Jane Doe',
  assistedDigital: false,
  email: 'jane.doe@example.org',
  telephone: '07123 456321',
  address: {
    line1: "3 Fisherman's Row",
    line2: 'Newlyn',
    townOrCity: 'Penzance',
    county: 'Cornwall',
    postcode: 'tr185hw'
  },
  administration: 'England',
  channel: 'web',
  ...overrides
})

describe('#users routes', () => {
  let server
  let kit

  const bearer = (name) =>
    kit.bearer('staff', {
      oid: `${name}-oid`,
      email: name === 'manager' ? managerEmail : `${name}@example.org`
    })

  const call = async (method, url, { as = 'manager', payload, headers } = {}) =>
    server.inject({
      method,
      url,
      payload,
      headers: {
        ...(as === 'user'
          ? { authorization: await kit.bearer('user') }
          : as
            ? { authorization: await bearer(as) }
            : {}),
        ...headers
      }
    })

  const provision = (name, roleKeys) =>
    call('POST', '/v1/staff', {
      payload: { email: `${name}@example.org`, displayName: name, roleKeys }
    })

  const create = async (overrides, as = 'manager') =>
    call('POST', '/v1/users', { as, payload: validBody(overrides) })

  beforeAll(async () => {
    process.env.INITIAL_SERVICE_MANAGERS = JSON.stringify([
      { email: managerEmail, displayName: 'Mary Manager' }
    ])
    kit = await createEntraTestKit()
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))

    server.app.invitationNotifier = { send: async () => {} }

    await provision('fdst', ['fdst'])
    await provision('otherops', ['other-operations'])
    await provision('helpline', ['helpline'])
    await provision('compliance', ['compliance'])
  })

  afterAll(async () => {
    delete process.env.INITIAL_SERVICE_MANAGERS
    await server.stop({ timeout: 1000 })
  })

  describe('POST /v1/users', () => {
    test('Should create a user with sequential number, normalised postcode and ETag', async () => {
      const first = await create({ email: 'first@example.org' })
      const second = await create({ email: 'second@example.org' })

      expect(first.statusCode).toBe(201)
      expect(first.headers.location).toBe(`/v1/users/${first.result.id}`)
      expect(first.headers.etag).toBe('"2"')
      expect(first.headers['cache-control']).toBe('no-store')
      expect(first.result).toMatchObject({
        fullName: 'Jane Doe',
        status: 'invited',
        address: { postcode: 'TR18 5HW' },
        invitation: { status: 'sent' },
        version: 2
      })
      expect(second.result.userNumber).toBe(first.result.userNumber + 1)
    })

    test('Should allow FDST to create and support assisted digital without email', async () => {
      const { statusCode, result } = await create(
        { assistedDigital: true, email: undefined, telephone: undefined },
        'fdst'
      )

      expect(statusCode).toBe(201)
      expect(result.email).toBeNull()
      expect(result.createdBy.displayName).toBe('fdst')
    })

    test('Should persist and return userVessels, and omit them when not supplied', async () => {
      const userVessels = [{ id: 'v-1', legacyId: 'BM45', role: 'Owner' }]
      const withVessels = await create({
        email: 'vessels@example.org',
        userVessels
      })
      const without = await create({ email: 'novessels@example.org' })
      const stored = await server.db
        .collection('users')
        .findOne({ id: without.result.id })
      const fetched = await call('GET', `/v1/users/${withVessels.result.id}`)

      expect(withVessels.statusCode).toBe(201)
      expect(withVessels.result.userVessels).toEqual(userVessels)
      expect(fetched.result.userVessels).toEqual(userVessels)
      expect(without.result).not.toHaveProperty('userVessels')
      expect(stored).not.toHaveProperty('userVessels')
    })

    test.each([
      ['not an array', 'v-1'],
      ['an item missing legacyId', [{ id: 'v-1', role: 'Owner' }]],
      [
        'an item with a non-string role',
        [{ id: 'v-1', legacyId: 'BM45', role: 1 }]
      ],
      [
        'an item with an unknown key',
        [{ id: 'v-1', legacyId: 'BM45', role: 'Owner', extra: true }]
      ]
    ])('Should reject userVessels that is %s', async (_name, userVessels) => {
      const { statusCode, result } = await create({
        email: 'badvessels@example.org',
        userVessels
      })

      expect(statusCode).toBe(422)
      expect(result.error.details).toEqual([
        expect.objectContaining({ field: 'userVessels' })
      ])
    })

    test('Should list every field error (AC-2.1)', async () => {
      const { statusCode, result } = await call('POST', '/v1/users', {
        payload: {
          assistedDigital: false,
          telephone: 'abc',
          address: { postcode: 'nope' },
          administration: 'Mars'
        }
      })

      expect(statusCode).toBe(422)
      expect(result.error.code).toBe('VALIDATION_FAILED')
      const fields = result.error.details.map((d) => d.field)
      expect(fields).toEqual(
        expect.arrayContaining([
          'fullName',
          'email',
          'telephone',
          'address.line1',
          'address.townOrCity',
          'address.postcode',
          'administration',
          'channel'
        ])
      )
      expect(result.error.details.find((d) => d.field === 'email')).toEqual({
        field: 'email',
        code: 'REQUIRED',
        message: 'Enter an email address'
      })
    })

    test('Should reject unknown or immutable fields and a missing body', async () => {
      const unknown = await create({ status: 'accepted' })
      const noBody = await call('POST', '/v1/users', {})

      expect(unknown.statusCode).toBe(422)
      expect(noBody.statusCode).toBe(422)
    })

    test('Should reject duplicate email case-insensitively (AC-2.5)', async () => {
      await create({ email: 'Dup@Example.org' })
      const { statusCode, result } = await create({ email: 'dup@example.ORG' })

      expect(statusCode).toBe(409)
      expect(result.error.code).toBe('ALREADY_IN_USE')
    })

    test('Should enforce capabilities and principal kind', async () => {
      expect((await create({}, 'otherops')).statusCode).toBe(403)
      expect((await create({}, 'compliance')).statusCode).toBe(403)
      expect((await create({}, 'user')).statusCode).toBe(403)
      expect((await create({}, null)).statusCode).toBe(401)
    })
  })

  describe('GET /v1/users', () => {
    let smith
    let deactivated

    beforeAll(async () => {
      smith = (
        await create({
          fullName: 'Zed Smith',
          email: 'zed.smith@email.com',
          telephone: '01234 567 890',
          administration: 'Wales'
        })
      ).result
      deactivated = (
        await create({
          fullName: 'Old Smithson',
          email: 'old@example.org',
          administration: 'Scotland'
        })
      ).result
      await server.db
        .collection('users')
        .updateOne({ id: deactivated.id }, { $set: { status: 'deactivated' } })
    })

    test('Should exclude deactivated users by default and include them for s or status (AC-2.2)', async () => {
      const byDefault = await call('GET', '/v1/users?pageSize=100')
      const bySearch = await call('GET', '/v1/users?s=smith')
      const byStatus = await call('GET', '/v1/users?status=deactivated')

      expect(byDefault.result.items.map((u) => u.id)).not.toContain(
        deactivated.id
      )
      expect(bySearch.result.items.map((u) => u.id)).toEqual(
        expect.arrayContaining([smith.id, deactivated.id])
      )
      expect(
        byStatus.result.items.every((u) => u.status === 'deactivated')
      ).toBe(true)
      expect(byStatus.result.items.map((u) => u.id)).toContain(deactivated.id)
    })

    test('Should search contact details only with the capability (AC-2.3, AC-5.1)', async () => {
      const privileged = await call('GET', '/v1/users?s=@email.com')
      const phone = await call('GET', '/v1/users?s=012345 67')
      const restricted = await call('GET', '/v1/users?s=@email.com', {
        as: 'otherops'
      })
      const restrictedList = await call('GET', '/v1/users?pageSize=100', {
        as: 'otherops'
      })

      expect(privileged.result.items.map((u) => u.id)).toEqual([smith.id])
      expect(phone.result.items.map((u) => u.id)).toEqual([smith.id])
      expect(restricted.result.totalItems).toBe(0)
      expect(restrictedList.result.items.length).toBeGreaterThan(0)
      restrictedList.result.items.forEach((item) => {
        expect(item.email).toBeNull()
        expect(item.telephone).toBeNull()
        expect(item.contactDetailsRestricted).toBe(true)
      })
      expect(restrictedList.headers['cache-control']).not.toBe('no-store')
      expect(JSON.stringify(restrictedList.result)).not.toContain('@')
    })

    test('Should filter, sort and paginate', async () => {
      const filtered = await call(
        'GET',
        '/v1/users?administration=Wales&administration=Scotland&assistedDigital=no&status=invited&sort=fullName&pageSize=1&page=1'
      )
      const yes = await call('GET', '/v1/users?assistedDigital=yes')

      expect(filtered.result).toMatchObject({
        page: 1,
        pageSize: 1,
        totalItems: 1,
        totalPages: 1
      })
      expect(filtered.result.items[0].id).toBe(smith.id)
      expect(yes.result.items.every((u) => u.assistedDigital)).toBe(true)

      const asc = await call('GET', '/v1/users?sort=fullName&pageSize=100')
      const names = asc.result.items.map((u) => u.fullName.toLowerCase())
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    })

    test('Should resolve a batch of ids ignoring other filters and support lookup view', async () => {
      const { result } = await call(
        'GET',
        `/v1/users?ids=${deactivated.id},${smith.id}&status=created&view=lookup`
      )

      expect(result.items).toHaveLength(2)
      expect(Object.keys(result.items[0]).sort()).toEqual([
        'fullName',
        'id',
        'status',
        'userNumber'
      ])
    })

    test('Should reject too many ids and invalid query values', async () => {
      const ids = Array.from({ length: 101 }, (_, i) => `id${i}`).join(',')

      expect((await call('GET', `/v1/users?ids=${ids}`)).statusCode).toBe(422)
      expect((await call('GET', '/v1/users?pageSize=1000')).statusCode).toBe(
        422
      )
      expect((await call('GET', '/v1/users?sort=email')).statusCode).toBe(422)
    })

    test('Should treat regex characters in the search literally', async () => {
      const { statusCode, result } = await call('GET', '/v1/users?s=.*')

      expect(statusCode).toBe(200)
      expect(result.totalItems).toBe(0)
    })

    test('Should exclude users linked to a vessel', async () => {
      await server.db
        .collection('vessel-links')
        .insertOne({ userId: smith.id, vesselId: 'V1' })
      const { result } = await call(
        'GET',
        '/v1/users?notLinkedToVesselId=V1&pageSize=100'
      )

      expect(result.items.map((u) => u.id)).not.toContain(smith.id)
    })

    test('Should require users.read', async () => {
      expect((await call('GET', '/v1/users', { as: 'user' })).statusCode).toBe(
        403
      )
    })
  })

  describe('GET /v1/users/{userId}', () => {
    test('Should return the profile with ETag, and 404 when unknown', async () => {
      const created = (await create({ email: 'profile@example.org' })).result
      const found = await call('GET', `/v1/users/${created.id}`)
      const missing = await call('GET', '/v1/users/unknown')
      const restricted = await call('GET', `/v1/users/${created.id}`, {
        as: 'otherops'
      })

      expect(found.statusCode).toBe(200)
      expect(found.headers.etag).toBe('"2"')
      expect(found.result.email).toBe('profile@example.org')
      expect(missing.statusCode).toBe(404)
      expect(missing.result.error.code).toBe('USER_NOT_FOUND')
      expect(restricted.result.email).toBeNull()
      expect(restricted.result.invitation.sentTo).toBeNull()
      expect(restricted.result.contactDetailsRestricted).toBe(true)
    })
  })

  describe('PATCH /v1/users/{userId}', () => {
    let user
    const patch = (payload, { as, ifMatch = '"2"', id = user.id } = {}) =>
      call('PATCH', `/v1/users/${id}`, {
        as,
        payload,
        headers: ifMatch ? { 'if-match': ifMatch } : {}
      })

    beforeEach(async () => {
      user = (await create({ email: `u${Date.now()}@example.org` })).result
    })

    test('Should amend permitted fields, bump the version and audit field names only', async () => {
      const { statusCode, result, headers } = await patch({
        fullName: 'Jane Smith',
        telephone: '0123 4567'
      })

      expect(statusCode).toBe(200)
      expect(result).toMatchObject({ fullName: 'Jane Smith', version: 3 })
      expect(headers.etag).toBe('"3"')

      const event = await server.db.collection('audit-events').findOne({
        'action.code': 'USER_DETAILS_AMENDED',
        'recordReference.id': user.id
      })
      expect(event.details).toEqual({ fields: ['fullName', 'telephone'] })
      expect(JSON.stringify(event)).not.toContain('0123 4567')
      expect(JSON.stringify(event)).not.toContain('@example.org')
    })

    test('Should amend userVessels', async () => {
      const userVessels = [{ id: 'v-2', legacyId: 'PH1', role: 'Skipper' }]
      const { statusCode, result } = await patch({ userVessels })

      expect(statusCode).toBe(200)
      expect(result.userVessels).toEqual(userVessels)
    })

    test('Should return 412 for a stale If-Match and change nothing (AC-2.4)', async () => {
      await patch({ fullName: 'First' })
      const stale = await patch({ fullName: 'Second' })
      const stored = await server.db
        .collection('users')
        .findOne({ id: user.id })

      expect(stale.statusCode).toBe(412)
      expect(stored.fullName).toBe('First')
    })

    test('Should resolve concurrent updates with exactly one winner', async () => {
      const results = await Promise.all([
        patch({ fullName: 'A' }),
        patch({ fullName: 'B' })
      ])

      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 412])
    })

    test('Should require If-Match and reject malformed values', async () => {
      expect(
        (await patch({ fullName: 'X' }, { ifMatch: null })).statusCode
      ).toBe(428)
      expect(
        (await patch({ fullName: 'X' }, { ifMatch: 'abc' })).statusCode
      ).toBe(412)
    })

    test('Should validate, reject immutable fields and require email unless assisted digital', async () => {
      const invalid = await patch({ email: null, assistedDigital: true })
      const assisted = (
        await create({ assistedDigital: true, email: undefined })
      ).result
      const cleared = await patch(
        { email: null },
        { id: assisted.id, ifMatch: '"1"' }
      )
      const empty = await patch({})
      const dup = await patch({ email: 'FIRST@example.org' })

      expect(invalid.statusCode).toBe(422)
      expect(invalid.result.error.details.map((d) => d.field)).toEqual(
        expect.arrayContaining(['email', 'assistedDigital'])
      )
      expect(cleared.statusCode).toBe(200)
      expect(empty.statusCode).toBe(422)
      expect(dup.statusCode).toBe(409)
    })

    test('Should refuse amendment of a deactivated user and 404 unknown users', async () => {
      await server.db
        .collection('users')
        .updateOne({ id: user.id }, { $set: { status: 'deactivated' } })

      const blocked = await patch({ fullName: 'X' })
      const missing = await patch({ fullName: 'X' }, { id: 'unknown' })

      expect(blocked.statusCode).toBe(409)
      expect(blocked.result.error.code).toBe('USER_DEACTIVATED')
      expect(missing.statusCode).toBe(404)
    })

    test('Should fail closed for FDST limited amendment and enforce capabilities', async () => {
      const limited = await patch({ fullName: 'X' }, { as: 'fdst' })

      expect(limited.statusCode).toBe(403)
      expect(limited.result.error.code).toBe('ROLE_NOT_PERMITTED')
      expect(
        (await patch({ fullName: 'X' }, { as: 'helpline' })).statusCode
      ).toBe(403)
      expect((await patch({ fullName: 'X' }, { as: 'user' })).statusCode).toBe(
        403
      )
    })
  })
})
