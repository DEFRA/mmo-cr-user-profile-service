import { SignJWT, exportJWK, generateKeyPair } from 'jose'

export const userTenant = {
  issuer: 'https://user-tenant.example.test/v2.0',
  audience: 'api://ups-user',
  metadataUrl:
    'https://user-tenant.example.test/.well-known/openid-configuration',
  jwksUri: 'https://user-tenant.example.test/keys'
}

export const staffTenant = {
  issuer: 'https://staff-tenant.example.test/v2.0',
  audience: 'api://ups-staff',
  metadataUrl:
    'https://staff-tenant.example.test/.well-known/openid-configuration',
  jwksUri: 'https://staff-tenant.example.test/keys'
}

export const idClaim = 'oid'

/**
 * Test-only helper: sets the Entra environment, generates one signing key per
 * tenant, serves OIDC metadata and JWKS through the global fetch mock and
 * signs access tokens. Call before importing `#/server.js`.
 */
export async function createEntraTestKit({
  configureStaff = true,
  configureUser = true
} = {}) {
  const keys = {}

  for (const [name, tenant] of [
    ['user', userTenant],
    ['staff', staffTenant]
  ]) {
    const { publicKey, privateKey } = await generateKeyPair('RS256')
    const jwk = {
      ...(await exportJWK(publicKey)),
      kid: `${name}-key`,
      alg: 'RS256',
      use: 'sig'
    }
    keys[name] = { tenant, privateKey, jwk }
  }

  const otherKey = await generateKeyPair('RS256')

  process.env.ENTRA_USER_ID_CLAIM = idClaim
  if (configureUser) {
    process.env.ENTRA_USER_ISSUER = userTenant.issuer
    process.env.ENTRA_USER_AUDIENCE = userTenant.audience
    process.env.ENTRA_USER_OIDC_METADATA_URL = userTenant.metadataUrl
  }
  if (configureStaff) {
    process.env.ENTRA_STAFF_ISSUER = staffTenant.issuer
    process.env.ENTRA_STAFF_AUDIENCE = staffTenant.audience
    process.env.ENTRA_STAFF_OIDC_METADATA_URL = staffTenant.metadataUrl
  }

  const routes = new Map()
  for (const { tenant, jwk } of Object.values(keys)) {
    routes.set(tenant.metadataUrl, { jwks_uri: tenant.jwksUri })
    routes.set(tenant.jwksUri, { keys: [jwk] })
  }

  globalThis.fetchMock.mockResponse(async (request) => {
    const body = routes.get(request.url)
    return body
      ? { body: JSON.stringify(body), status: 200 }
      : { body: 'not found', status: 404 }
  })

  async function sign(
    kind,
    claims = {},
    {
      signingKey,
      algorithm = 'RS256',
      issuer,
      audience,
      expiresIn = '5m',
      notBefore
    } = {}
  ) {
    const { tenant, privateKey } = keys[kind]
    const jwt = new SignJWT({ [idClaim]: `${kind}-subject-1`, ...claims })
      .setProtectedHeader({ alg: algorithm, kid: `${kind}-key` })
      .setIssuer(issuer ?? tenant.issuer)
      .setAudience(audience ?? tenant.audience)
      .setIssuedAt()
      .setExpirationTime(expiresIn)

    if (notBefore) {
      jwt.setNotBefore(notBefore)
    }

    return jwt.sign(signingKey ?? privateKey)
  }

  return {
    keys,
    otherPrivateKey: otherKey.privateKey,
    sign,
    bearer: async (kind, claims, options) =>
      `Bearer ${await sign(kind, claims, options)}`
  }
}

export function clearEntraTestEnv() {
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('ENTRA_')) {
      delete process.env[name]
    }
  }
}
