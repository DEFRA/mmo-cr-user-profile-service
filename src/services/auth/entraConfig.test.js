import { resolveEntraConfig } from '#/services/auth/entraConfig.js'

const base = {
  userIssuer: null,
  userAudience: null,
  userOidcMetadataUrl: null,
  deprecatedIssuer: null,
  deprecatedAudience: null,
  deprecatedOidcMetadataUrl: null,
  staffIssuer: null,
  staffAudience: null,
  staffOidcMetadataUrl: null,
  allowedAlgorithms: 'RS256',
  userIdClaim: 'oid',
  requestTimeoutMs: 2000,
  metadataRefreshIntervalSeconds: 3600,
  minimumRefreshIntervalSeconds: 60
}

const staff = {
  staffIssuer: 'https://staff.example/v2.0',
  staffAudience: 'api://staff',
  staffOidcMetadataUrl: 'https://staff.example/.well-known/openid-configuration'
}

describe('#resolveEntraConfig', () => {
  test('Should disable both tenants when nothing is configured', () => {
    expect(resolveEntraConfig(base).tenants).toEqual([])
  })

  test('Should fall back to deprecated user variables', () => {
    const { tenants } = resolveEntraConfig({
      ...base,
      deprecatedIssuer: 'https://old.example/v2.0',
      deprecatedAudience: 'api://old',
      deprecatedOidcMetadataUrl: 'https://old.example/oidc'
    })

    expect(tenants).toEqual([
      {
        kind: 'user',
        issuer: 'https://old.example/v2.0',
        audience: 'api://old',
        metadataUrl: 'https://old.example/oidc'
      }
    ])
  })

  test('Should prefer new user variables over deprecated ones', () => {
    const { tenants } = resolveEntraConfig({
      ...base,
      userIssuer: 'https://new.example/v2.0',
      userAudience: 'api://new',
      userOidcMetadataUrl: 'https://new.example/oidc',
      deprecatedIssuer: 'https://old.example/v2.0',
      deprecatedAudience: 'api://old',
      deprecatedOidcMetadataUrl: 'https://old.example/oidc'
    })

    expect(tenants[0]).toMatchObject({
      issuer: 'https://new.example/v2.0',
      audience: 'api://new'
    })
  })

  test('Should ignore incomplete or non-https user configuration', () => {
    expect(
      resolveEntraConfig({ ...base, userIssuer: 'https://x/v2.0' }).tenants
    ).toEqual([])
    expect(
      resolveEntraConfig({
        ...base,
        userIssuer: 'https://x/v2.0',
        userAudience: 'a',
        userOidcMetadataUrl: 'http://x/oidc'
      }).tenants
    ).toEqual([])
  })

  test('Should enable staff when all three values are set', () => {
    expect(resolveEntraConfig({ ...base, ...staff }).tenants[0].kind).toBe(
      'staff'
    )
  })

  test.each([
    ['one', { staffIssuer: staff.staffIssuer }],
    [
      'two',
      { staffIssuer: staff.staffIssuer, staffAudience: staff.staffAudience }
    ]
  ])('Should fail startup when %s staff value is set', (_, partial) => {
    expect(() => resolveEntraConfig({ ...base, ...partial })).toThrow(/partial/)
  })

  test('Should fail startup for an insecure staff metadata URL', () => {
    expect(() =>
      resolveEntraConfig({
        ...base,
        ...staff,
        staffOidcMetadataUrl: 'http://staff.example/oidc'
      })
    ).toThrow(/https/)
  })

  test('Should fail startup when both tenants share an issuer', () => {
    expect(() =>
      resolveEntraConfig({
        ...base,
        ...staff,
        userIssuer: staff.staffIssuer,
        userAudience: 'api://user',
        userOidcMetadataUrl: 'https://user.example/oidc'
      })
    ).toThrow(/same issuer/)
  })

  test('Should parse the algorithm allow-list', () => {
    expect(
      resolveEntraConfig({ ...base, allowedAlgorithms: 'RS256, PS256' })
        .algorithms
    ).toEqual(['RS256', 'PS256'])
  })
})
