import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

const managerEmail = 'manager@example.org'
const body = (overrides = {}) => ({
  fullName: 'Jane Doe',
  assistedDigital: false,
  email: 'jane@example.org',
  telephone: '0123 4567',
  address: { line1: '1 Quay', townOrCity: 'Penzance', postcode: 'TR18 5HW' },
  administration: 'England',
  channel: 'web',
  ...overrides
})

describe('#user lifecycle and invitations', () => {
  let server
  let kit
  let send
  let seq = 0

  const call = async (method, url, { as = 'manager', payload } = {}) => {
    let authorization
    if (as === 'user') {
      authorization = await kit.bearer('user')
    } else if (as?.startsWith('subject:')) {
      authorization = await kit.bearer('user', { oid: as.slice(8) })
    } else if (as) {
      authorization = await kit.bearer('staff', {
        oid: `${as}-oid`,
        email: as === 'manager' ? managerEmail : `${as}@example.org`
      })
    }

    return server.inject({
      method,
      url,
      payload,
      headers: authorization ? { authorization } : {}
    })
  }

  const create = async (overrides) => {
    seq += 1
    return call('POST', '/v1/users', {
      payload: body({ email: `user${seq}@example.org`, ...overrides })
    })
  }
  const latestToken = () => send.mock.calls.at(-1)[0].token
  const accept = (token, as = `subject:sub-${seq}`) =>
    call('POST', '/v1/invitations/accept', { as, payload: { token } })

  beforeAll(async () => {
    process.env.INITIAL_SERVICE_MANAGERS = JSON.stringify([
      { email: managerEmail, displayName: 'Mary Manager' }
    ])
    kit = await createEntraTestKit()
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))

    for (const [name, role] of [
      ['fdst', 'fdst'],
      ['helpline', 'helpline']
    ]) {
      await call('POST', '/v1/staff', {
        payload: {
          email: `${name}@example.org`,
          displayName: name,
          roleKeys: [role]
        }
      })
    }
  })

  beforeEach(() => {
    send = vi.fn(async () => {})
    server.app.invitationNotifier = { send }
  })

  afterAll(async () => {
    delete process.env.INITIAL_SERVICE_MANAGERS
    await server.stop({ timeout: 1000 })
  })

  describe('invitation issue', () => {
    test('Should invite on create with email and store only a hashed 256-bit token (AC-3.1)', async () => {
      const { result } = await create()
      const token = latestToken()
      const stored = await server.db
        .collection('invitations')
        .findOne({ userId: result.id })

      expect(result.status).toBe('invited')
      expect(result.invitation).toMatchObject({
        status: 'sent',
        sentTo: `user${seq}@example.org`
      })
      expect(Buffer.from(token, 'base64url')).toHaveLength(32)
      expect(JSON.stringify(stored)).not.toContain(token)
      expect(stored.tokenHash).toHaveLength(64)
      const days =
        (new Date(result.invitation.expiresAt) - Date.now()) / 86_400_000
      expect(days).toBeGreaterThan(6.9)
      expect(days).toBeLessThanOrEqual(7)
    })

    test('Should leave an assisted digital user without email created', async () => {
      const { result } = await create({
        assistedDigital: true,
        email: undefined
      })

      expect(result.status).toBe('created')
      expect(result.invitation.status).toBe('none')
      expect(send).not.toHaveBeenCalled()
    })

    test('Should still create the user when notification fails and audit it', async () => {
      send.mockRejectedValueOnce(new Error('down'))
      const { statusCode, result } = await create()

      expect(statusCode).toBe(201)
      expect(result.status).toBe('created')
      expect(result.invitation.status).toBe('failed')
      expect(
        await server.db.collection('audit-events').countDocuments({
          'action.code': 'USER_INVITATION_FAILED',
          'recordReference.id': result.id
        })
      ).toBe(1)
    })

    test('Should fail closed with the default provider', async () => {
      const { createInvitationNotifier } =
        await import('#/services/notifications/invitationNotifier.js')
      const info = vi.fn()

      await expect(
        createInvitationNotifier('none', { info }).send({})
      ).rejects.toThrow('No invitation notification provider')
      await createInvitationNotifier('log', { info }).send({
        token: 'secret-token'
      })
      expect(info).toHaveBeenCalledWith(
        '[INVITATION][NOTIFIER][send][REQUESTED][{"provider":"log"}]'
      )
    })

    test('Should resend, invalidating the prior token (AC-3.5)', async () => {
      const { result } = await create()
      const first = latestToken()
      const resend = await call('POST', `/v1/users/${result.id}/invitations`)
      const second = latestToken()

      expect(resend.statusCode).toBe(200)
      expect(second).not.toBe(first)
      expect((await accept(first)).statusCode).toBe(410)
      expect((await accept(second)).statusCode).toBe(200)
    })

    test('Should restrict resend by state, email and capability', async () => {
      const assisted = (
        await create({ assistedDigital: true, email: undefined })
      ).result
      const accepted = (await create()).result
      await accept(latestToken())

      const noEmail = await call('POST', `/v1/users/${assisted.id}/invitations`)
      const done = await call('POST', `/v1/users/${accepted.id}/invitations`)
      const forbidden = await call(
        'POST',
        `/v1/users/${assisted.id}/invitations`,
        { as: 'helpline' }
      )

      expect(noEmail.statusCode).toBe(422)
      expect(done.statusCode).toBe(409)
      expect(forbidden.statusCode).toBe(403)
      expect(
        (await call('POST', '/v1/users/nope/invitations')).statusCode
      ).toBe(404)
    })
  })

  describe('acceptance', () => {
    test('Should link the identity, accept and reject reuse (AC-3.4)', async () => {
      const { result } = await create()
      const token = latestToken()
      const ok = await accept(token)
      const reuse = await accept(token, 'subject:another')
      const stored = await server.db
        .collection('users')
        .findOne({ id: result.id })

      expect(ok.result).toMatchObject({ id: result.id, status: 'accepted' })
      expect(stored.identity.subjectId).toBe(`sub-${seq}`)
      expect(stored.invitation.status).toBe('accepted')
      expect(reuse.statusCode).toBe(410)
    })

    test('Should answer 404 for unknown tokens and 410 for expired tokens', async () => {
      const unknown = await accept('x'.repeat(43), 'subject:s1')
      const { result } = await create()
      await server.db
        .collection('invitations')
        .updateOne({ userId: result.id }, { $set: { expiresAt: new Date(0) } })
      const expired = await accept(latestToken(), 'subject:s2')

      expect(unknown.statusCode).toBe(404)
      expect(expired.statusCode).toBe(410)
      expect(expired.result.error.code).toBe('INVITATION_EXPIRED')
    })

    test('Should refuse staff tokens, anonymous calls and malformed bodies', async () => {
      await create()
      const token = latestToken()

      expect((await accept(token, 'manager')).statusCode).toBe(403)
      expect((await accept(token, null)).statusCode).toBe(401)
      expect(
        (
          await call('POST', '/v1/invitations/accept', {
            as: 'user',
            payload: {}
          })
        ).statusCode
      ).toBe(422)
    })

    test('Should link a subject to only one user and keep the invitation usable', async () => {
      await create()
      await accept(latestToken(), 'subject:shared')
      await create()
      const second = latestToken()
      const clash = await accept(second, 'subject:shared')
      const retry = await accept(second, 'subject:free')

      expect(clash.statusCode).toBe(409)
      expect(clash.result.error.code).toBe('IDENTITY_ALREADY_LINKED')
      expect(retry.statusCode).toBe(200)
    })

    test('Should allow only one of two concurrent acceptances', async () => {
      await create()
      const token = latestToken()
      const results = await Promise.all([
        accept(token, 'subject:race-a'),
        accept(token, 'subject:race-b')
      ])

      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 410])
    })
  })

  describe('revocation', () => {
    test('Should revoke without changing the account status and be idempotent (AC-3.6)', async () => {
      const { result } = await create()
      const token = latestToken()
      const revoke = () =>
        call('POST', `/v1/users/${result.id}/invitations/revoke`)
      const first = await revoke()
      const second = await revoke()

      expect(first.result).toMatchObject({
        status: 'invited',
        invitation: { status: 'revoked' }
      })
      expect(second.statusCode).toBe(200)
      expect(
        await server.db.collection('audit-events').countDocuments({
          'action.code': 'USER_INVITATION_REVOKED',
          'recordReference.id': result.id
        })
      ).toBe(1)
      expect((await accept(token)).statusCode).toBe(410)

      await call('POST', `/v1/users/${result.id}/invitations`)
      expect((await accept(latestToken())).statusCode).toBe(200)
    })

    test('Should not revoke accepted or absent invitations', async () => {
      const done = (await create()).result
      await accept(latestToken())
      const none = (await create({ assistedDigital: true, email: undefined }))
        .result

      expect(
        (await call('POST', `/v1/users/${done.id}/invitations/revoke`))
          .statusCode
      ).toBe(409)
      expect(
        (await call('POST', `/v1/users/${none.id}/invitations/revoke`)).result
          .error.code
      ).toBe('NO_PENDING_INVITATION')
      expect(
        (
          await call('POST', `/v1/users/${done.id}/invitations/revoke`, {
            as: 'helpline'
          })
        ).statusCode
      ).toBe(403)
    })
  })

  describe('deactivation and reactivation', () => {
    test('Should deactivate, retain data, revoke invitations and be idempotent (AC-3.2)', async () => {
      const { result } = await create()
      const token = latestToken()
      const deactivate = () =>
        call('POST', `/v1/users/${result.id}/deactivation`)
      const first = await deactivate()
      const second = await deactivate()
      const list = await call('GET', '/v1/users?pageSize=100')

      expect(first.result).toMatchObject({
        status: 'deactivated',
        previousStatus: 'invited',
        invitation: { status: 'revoked' }
      })
      expect(second.statusCode).toBe(200)
      expect(second.result.version).toBe(first.result.version)
      expect(
        await server.db.collection('audit-events').countDocuments({
          'action.code': 'USER_DEACTIVATED',
          'recordReference.id': result.id
        })
      ).toBe(1)
      expect(list.result.items.map((u) => u.id)).not.toContain(result.id)
      expect((await accept(token)).statusCode).toBe(410)
    })

    test('Should restore the previous status on reactivation (AC-3.3)', async () => {
      const invited = (await create()).result
      const acceptedUser = (await create()).result
      await accept(latestToken())

      for (const id of [invited.id, acceptedUser.id]) {
        await call('POST', `/v1/users/${id}/deactivation`)
      }
      const a = await call('POST', `/v1/users/${invited.id}/reactivation`)
      const b = await call('POST', `/v1/users/${acceptedUser.id}/reactivation`)
      const again = await call(
        'POST',
        `/v1/users/${acceptedUser.id}/reactivation`
      )

      expect(a.result).toMatchObject({
        status: 'invited',
        previousStatus: null
      })
      expect(b.result.status).toBe('accepted')
      expect(again.statusCode).toBe(409)
      expect(again.result.error.code).toBe('USER_NOT_DEACTIVATED')
    })

    test('Should default to accepted when no previous status is held', async () => {
      const { result } = await create()
      await server.db
        .collection('users')
        .updateOne(
          { id: result.id },
          { $set: { status: 'deactivated', previousStatus: null } }
        )

      expect(
        (await call('POST', `/v1/users/${result.id}/reactivation`)).result
          .status
      ).toBe('accepted')
    })

    test('Should enforce capabilities and fail closed for FDST limited deactivation', async () => {
      const { result } = await create()
      const limited = await call(
        'POST',
        `/v1/users/${result.id}/deactivation`,
        {
          as: 'fdst'
        }
      )

      expect(limited.statusCode).toBe(403)
      expect(limited.result.error.code).toBe('ROLE_NOT_PERMITTED')
      expect(
        (
          await call('POST', `/v1/users/${result.id}/deactivation`, {
            as: 'helpline'
          })
        ).statusCode
      ).toBe(403)
      expect(
        (
          await call('POST', `/v1/users/${result.id}/reactivation`, {
            as: 'fdst'
          })
        ).statusCode
      ).toBe(403)
      expect(
        (await call('POST', '/v1/users/unknown/deactivation')).statusCode
      ).toBe(404)
    })
  })

  describe('role lookup for persisted users', () => {
    test('Should return the user principal, and nothing effective once deactivated', async () => {
      const { result } = await create({
        userVessels: [{ id: 'v-1', legacyId: 'L1', role: 'Owner' }]
      })

      const active = await call('GET', `/users/${result.id}/roles`, {
        as: 'user'
      })
      await call('POST', `/v1/users/${result.id}/deactivation`)
      const gone = await call('GET', `/users/${result.id}/roles`, {
        as: 'user'
      })

      expect(active.result).toMatchObject({
        principalId: result.id,
        kind: 'user',
        status: 'invited',
        roles: ['v-1--Owner'],
        capabilities: [],
        vesselLinks: [{ vesselId: 'v-1', role: 'Owner' }]
      })
      expect(gone.result).toMatchObject({
        status: 'deactivated',
        roles: [],
        capabilities: [],
        vesselLinks: []
      })
    })
  })
})
