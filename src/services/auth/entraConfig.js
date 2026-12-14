const tenantSettingCount = 3

const nonEmpty = (value) =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null

const isHttpsUrl = (value) => {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

function resolveUserTenant(entra) {
  const issuer = nonEmpty(entra.userIssuer) ?? nonEmpty(entra.deprecatedIssuer)
  const audience =
    nonEmpty(entra.userAudience) ?? nonEmpty(entra.deprecatedAudience)
  const metadataUrl =
    nonEmpty(entra.userOidcMetadataUrl) ??
    nonEmpty(entra.deprecatedOidcMetadataUrl)

  // Fail closed: an incomplete or invalid user configuration never authenticates
  if (!issuer || !audience || !metadataUrl || !isHttpsUrl(metadataUrl)) {
    return null
  }

  return { kind: 'user', issuer, audience, metadataUrl }
}

function resolveStaffTenant(entra) {
  const issuer = nonEmpty(entra.staffIssuer)
  const audience = nonEmpty(entra.staffAudience)
  const metadataUrl = nonEmpty(entra.staffOidcMetadataUrl)
  const configured = [issuer, audience, metadataUrl].filter(Boolean).length

  if (configured === 0) {
    return null
  }

  if (configured !== tenantSettingCount) {
    throw new Error(
      'Staff Entra configuration is partial: ENTRA_STAFF_ISSUER, ENTRA_STAFF_AUDIENCE and ENTRA_STAFF_OIDC_METADATA_URL must be set together'
    )
  }

  if (!isHttpsUrl(metadataUrl)) {
    throw new Error('ENTRA_STAFF_OIDC_METADATA_URL must be a valid https URL')
  }

  return { kind: 'staff', issuer, audience, metadataUrl }
}

/**
 * Resolves the two tenant configurations from the convict `entra` block.
 * Throws (startup failure) for partial staff configuration or when both
 * tenants share an issuer.
 */
export function resolveEntraConfig(entra) {
  const user = resolveUserTenant(entra)
  const staff = resolveStaffTenant(entra)

  if (user?.issuer && user.issuer === staff?.issuer) {
    throw new Error('User and staff tenants must not share the same issuer')
  }

  const algorithms = String(entra.allowedAlgorithms)
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean)

  return {
    tenants: [user, staff].filter(Boolean),
    algorithms: algorithms.length > 0 ? algorithms : ['RS256'],
    userIdClaim: nonEmpty(entra.userIdClaim),
    serviceAppIds: new Set(
      String(entra.serviceAllowedAppIds ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    ),
    requestTimeoutMs: entra.requestTimeoutMs,
    refreshIntervalSeconds: entra.metadataRefreshIntervalSeconds,
    minimumRefreshIntervalSeconds: entra.minimumRefreshIntervalSeconds
  }
}
