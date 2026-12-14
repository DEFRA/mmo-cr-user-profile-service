import { createEntraTestKit } from '#/test-utils/entraTestKit.js'
import { resolveEntraConfig } from '#/services/auth/entraConfig.js'
import { createEntraTokenValidator } from '#/services/auth/entraTokenValidator.js'

describe('#entraTokenValidator', () => {
  let kit
  let validate

  const configFor = (overrides = {}) =>
    resolveEntraConfig({
      userIssuer: process.env.ENTRA_USER_ISSUER,
      userAudience: process.env.ENTRA_USER_AUDIENCE,
      userOidcMetadataUrl: process.env.ENTRA_USER_OIDC_METADATA_URL,
      staffIssuer: process.env.ENTRA_STAFF_ISSUER,
      staffAudience: process.env.ENTRA_STAFF_AUDIENCE,
      staffOidcMetadataUrl: process.env.ENTRA_STAFF_OIDC_METADATA_URL,
      allowedAlgorithms: 'RS256',
      userIdClaim: 'oid',
      requestTimeoutMs: 2000,
      metadataRefreshIntervalSeconds: 3600,
      minimumRefreshIntervalSeconds: 60,
      ...overrides
    })

  beforeEach(async () => {
    kit = await createEntraTestKit()
    validate = createEntraTokenValidator(configFor())
  })

  const expectRejected = async (token, category) => {
    await expect(validate(token)).rejects.toMatchObject({
      name: 'TokenValidationError',
      ...(category ? { category } : {})
    })
  }

  test('Should classify a valid External ID token as user (AC-A.1)', async () => {
    await expect(validate(await kit.sign('user'))).resolves.toEqual({
      kind: 'user',
      subjectId: 'user-subject-1'
    })
  })

  test('Should classify a valid workforce token as staff (AC-A.1)', async () => {
    await expect(validate(await kit.sign('staff'))).resolves.toEqual({
      kind: 'staff',
      subjectId: 'staff-subject-1'
    })
  })

  test('Should not let claims spoof the principal kind (AC-A.1, AC-A.8)', async () => {
    const token = await kit.sign('user', {
      kind: 'staff',
      roles: ['service-manager'],
      groups: ['admins']
    })

    await expect(validate(token)).resolves.toMatchObject({ kind: 'user' })
  })

  test('Should reject an unknown issuer (AC-A.2)', async () => {
    await expectRejected(
      await kit.sign('user', {}, { issuer: 'https://evil.example/v2.0' }),
      'untrusted-issuer'
    )
  })

  test('Should reject a wrong audience (AC-A.2)', async () => {
    await expectRejected(
      await kit.sign('user', {}, { audience: 'api://other' }),
      'ERR_JWT_CLAIM_VALIDATION_FAILED'
    )
  })

  test('Should reject an invalid signature (AC-A.2)', async () => {
    await expectRejected(
      await kit.sign('user', {}, { signingKey: kit.otherPrivateKey })
    )
  })

  test('Should reject a disallowed algorithm (AC-A.2)', async () => {
    const strict = createEntraTokenValidator(
      configFor({ allowedAlgorithms: 'PS256' })
    )

    await expect(strict(await kit.sign('user'))).rejects.toMatchObject({
      name: 'TokenValidationError'
    })
  })

  test('Should reject an expired token (AC-A.2)', async () => {
    await expectRejected(
      await kit.sign(
        'user',
        {},
        { expiresIn: Math.floor(Date.now() / 1000) - 600 }
      ),
      'ERR_JWT_EXPIRED'
    )
  })

  test('Should reject a token that is not yet valid (AC-A.2)', async () => {
    await expectRejected(
      await kit.sign('user', {}, { notBefore: '1h' }),
      'ERR_JWT_CLAIM_VALIDATION_FAILED'
    )
  })

  test('Should reject cross-tenant key substitution (AC-A.3)', async () => {
    // Staff issuer and audience, signed with the External ID tenant key
    await expectRejected(
      await kit.sign('staff', {}, { signingKey: kit.keys.user.privateKey })
    )
  })

  test('Should reject a token with a missing stable identifier', async () => {
    await expectRejected(
      await kit.sign('user', { oid: undefined }),
      'missing-subject'
    )
  })

  test('Should reject malformed input', async () => {
    await expectRejected('garbage', 'malformed-token')
  })

  test('Should fail closed when the identifier claim is not configured', async () => {
    const closed = createEntraTokenValidator(configFor({ userIdClaim: null }))

    await expect(closed(await kit.sign('user'))).rejects.toMatchObject({
      category: 'subject-claim-not-configured'
    })
  })

  test('Should reject staff tokens when staff access is disabled (AC-A.4)', async () => {
    const noStaff = createEntraTokenValidator(
      configFor({
        staffIssuer: null,
        staffAudience: null,
        staffOidcMetadataUrl: null
      })
    )

    await expect(noStaff(await kit.sign('staff'))).rejects.toMatchObject({
      category: 'untrusted-issuer'
    })
    await expect(noStaff(await kit.sign('user'))).resolves.toMatchObject({
      kind: 'user'
    })
  })

  test('Should fail closed when the metadata endpoint is unavailable', async () => {
    globalThis.fetchMock.mockResponse(async () => ({ body: 'x', status: 500 }))
    const failing = createEntraTokenValidator(configFor())

    await expectRejected(await kit.sign('user'))
    await expect(failing(await kit.sign('staff'))).rejects.toBeDefined()
  })
})
