import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose'

export class TokenValidationError extends Error {
  constructor(category) {
    super(category)
    this.name = 'TokenValidationError'
    this.category = category
  }
}

// One resolver and key cache per tenant; keys are never shared between tenants.
function createTenantKeyResolver(tenant, options) {
  const refreshMs = options.refreshIntervalSeconds * 1000
  const minimumMs = options.minimumRefreshIntervalSeconds * 1000
  let jwks = null
  let loadedAt = 0
  let lastAttemptAt = 0
  let pending = null

  async function loadMetadata() {
    const response = await fetch(tenant.metadataUrl, {
      signal: AbortSignal.timeout(options.requestTimeoutMs)
    })

    if (!response.ok) {
      throw new Error('metadata request failed')
    }

    const { jwks_uri: jwksUri } = await response.json()

    if (typeof jwksUri !== 'string') {
      throw new TypeError('metadata has no jwks_uri')
    }

    jwks = createRemoteJWKSet(new URL(jwksUri), {
      timeoutDuration: options.requestTimeoutMs,
      cooldownDuration: minimumMs,
      cacheMaxAge: refreshMs
    })
    loadedAt = Date.now()
  }

  async function ensureLoaded() {
    const now = Date.now()
    const stale = !jwks || now - loadedAt >= refreshMs

    if (!stale || (jwks && now - lastAttemptAt < minimumMs)) {
      return
    }

    lastAttemptAt = now
    pending ??= loadMetadata().finally(() => {
      pending = null
    })

    try {
      await pending
    } catch (error) {
      // Keep serving previously fetched keys if a refresh fails
      if (!jwks) {
        throw error
      }
    }
  }

  return async (header, token) => {
    await ensureLoaded()
    return jwks(header, token)
  }
}

/**
 * Creates the dual-tenant access-token validator. The unverified `iss` is
 * only used to select a configured tenant; all trust decisions use the
 * selected tenant's own issuer, audience, algorithms and signing keys.
 */
/** App-only tokens from the staff tenant whose app id is explicitly allow-listed. */
function allowListedServiceAppId(payload, tenant, entraConfig) {
  const appId = payload.azp ?? payload.appid

  return tenant.kind === 'staff' &&
    payload.idtyp === 'app' &&
    typeof appId === 'string' &&
    entraConfig.serviceAppIds?.has(appId)
    ? appId
    : null
}

export function createEntraTokenValidator(entraConfig) {
  const tenants = new Map(
    entraConfig.tenants.map((tenant) => [
      tenant.issuer,
      { tenant, getKey: createTenantKeyResolver(tenant, entraConfig) }
    ])
  )

  return async function validate(token) {
    if (!entraConfig.userIdClaim) {
      throw new TokenValidationError('subject-claim-not-configured')
    }

    let unverifiedIssuer
    try {
      unverifiedIssuer = decodeJwt(token).iss
    } catch {
      throw new TokenValidationError('malformed-token')
    }

    const selected =
      typeof unverifiedIssuer === 'string'
        ? tenants.get(unverifiedIssuer)
        : undefined

    if (!selected) {
      throw new TokenValidationError('untrusted-issuer')
    }

    const { tenant, getKey } = selected
    let payload

    try {
      ;({ payload } = await jwtVerify(token, getKey, {
        issuer: tenant.issuer,
        audience: tenant.audience,
        algorithms: entraConfig.algorithms,
        requiredClaims: ['exp']
      }))
    } catch (error) {
      throw new TokenValidationError(error.code ?? 'verification-failed')
    }

    // Service callers: app-only (client-credentials) tokens from the staff tenant
    // whose application id is explicitly allow-listed. Never inferred from claims alone.
    const serviceAppId = allowListedServiceAppId(payload, tenant, entraConfig)
    if (serviceAppId) {
      return { kind: 'service', subjectId: serviceAppId }
    }

    const subjectId = payload[entraConfig.userIdClaim]

    if (typeof subjectId !== 'string' || subjectId === '') {
      throw new TokenValidationError('missing-subject')
    }

    // kind comes from the verified tenant, never from a token claim. The email
    // is only used to link a pre-provisioned staff record on first sign-in.
    const email = [payload.email, payload.preferred_username].find(
      (value) => typeof value === 'string' && value.includes('@')
    )

    return {
      kind: tenant.kind,
      subjectId,
      ...(tenant.kind === 'staff' && email ? { email } : {})
    }
  }
}
