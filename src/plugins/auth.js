import Boom from '@hapi/boom'

import { config } from '#/config.js'
import { resolveEntraConfig } from '#/services/auth/entraConfig.js'
import { createEntraTokenValidator } from '#/services/auth/entraTokenValidator.js'
import {
  logDebug,
  logError,
  logWarn
} from '#/common/helpers/logging/trace-log.js'
import {
  bypassCredentials,
  isStaffAuthBypassActive,
  staffAuthBypassEnvironments,
  staffAuthStrategy
} from '#/services/staff/staffAuthBypass.js'

const LOG_JOURNEY = 'AUTHENTICATION'
const LOG_ENTITY = 'ACCESS-TOKEN'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'
const DENIED = 'DENIED'

const bearerPattern = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/

export const authStrategy = 'entra-jwt'
export { staffAuthStrategy }

// TEMPORARY: route `auth` option for the role lookup endpoints. Returns `false` (no
// token verification) only while AUTH_BYPASS_TOKEN_VERIFICATION is true. To restore
// verification, set the flag to false, or delete this helper and use
// `{ auth: authStrategy }` on those two routes.
export function roleLookupAuth(
  bypass = config.get('auth.bypassTokenVerification')
) {
  return bypass ? false : authStrategy
}

function logBypassStatus(server) {
  if (!config.get('auth.staffBypassEnabled')) {
    return
  }

  const permitted = isStaffAuthBypassActive()

  logWarn({
    journey: LOG_JOURNEY,
    entity: 'STAFF-BYPASS',
    fn: 'register',
    message: permitted ? 'ACTIVE' : 'REFUSED',
    data: {
      environment: config.get('cdpEnvironment'),
      permittedEnvironments: staffAuthBypassEnvironments
    },
    logger: server.logger
  })
}

// Registers the `entra-jwt` strategy. Credentials carry only the tenant-derived
// principal kind and stable subject id; capabilities are never taken from the token.
export const auth = {
  plugin: {
    name: 'auth',
    register: (server, options) => {
      const validate = createEntraTokenValidator(
        resolveEntraConfig(options?.entra ?? config.get('entra'))
      )

      const bearerScheme = () => ({
        authenticate: async (request, h) => {
          const match = bearerPattern.exec(request.headers.authorization ?? '')

          if (!match) {
            logWarn({
              journey: LOG_JOURNEY,
              entity: LOG_ENTITY,
              fn: 'authenticate',
              message: DENIED,
              data: { reason: 'BEARER_TOKEN_MISSING', statusCode: 401 },
              logger: request.logger
            })
            throw Boom.unauthorized(null, 'Bearer')
          }

          try {
            const principal = await validate(match[1])
            logDebug({
              journey: LOG_JOURNEY,
              entity: LOG_ENTITY,
              fn: 'authenticate',
              message: SUCCESS,
              data: { kind: principal.kind },
              logger: request.logger
            })
            return h.authenticated({ credentials: principal })
          } catch (error) {
            if (error.category) {
              logWarn({
                journey: LOG_JOURNEY,
                entity: LOG_ENTITY,
                fn: 'authenticate',
                message: DENIED,
                data: {
                  reason: 'TOKEN_REJECTED',
                  category: error.category,
                  statusCode: 401
                },
                logger: request.logger
              })
            } else {
              logError({
                journey: LOG_JOURNEY,
                entity: LOG_ENTITY,
                fn: 'authenticate',
                message: FAILURE,
                data: { reason: 'TOKEN_VALIDATION_ERROR', statusCode: 401 },
                error,
                logger: request.logger
              })
            }
            throw Boom.unauthorized(null, 'Bearer')
          }
        }
      })

      server.auth.scheme('entra-bearer', bearerScheme)

      // Used only by staff-only routes. With the temporary bypass active it skips token
      // verification entirely; otherwise it behaves exactly like `entra-bearer`.
      server.auth.scheme('entra-staff-bearer', (scheme, schemeOptions) => {
        const bearer = bearerScheme(scheme, schemeOptions)

        return {
          authenticate: (request, h) => {
            if (!isStaffAuthBypassActive()) {
              return bearer.authenticate(request, h)
            }

            logWarn({
              journey: LOG_JOURNEY,
              entity: LOG_ENTITY,
              fn: 'authenticate',
              message: 'STAFF-BYPASS',
              data: { reason: 'STAFF_AUTH_BYPASS_ACTIVE' },
              logger: request.logger
            })
            return h.authenticated({ credentials: bypassCredentials() })
          }
        }
      })

      server.auth.strategy(authStrategy, 'entra-bearer')
      server.auth.strategy(staffAuthStrategy, 'entra-staff-bearer')

      logBypassStatus(server)
    }
  }
}
