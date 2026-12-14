import Boom from '@hapi/boom'

import { config } from '#/config.js'
import { resolveEntraConfig } from '#/services/auth/entraConfig.js'
import { createEntraTokenValidator } from '#/services/auth/entraTokenValidator.js'

const bearerPattern = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/

export const authStrategy = 'entra-jwt'

// Registers the `entra-jwt` strategy. Credentials carry only the tenant-derived
// principal kind and stable subject id; capabilities are never taken from the token.
export const auth = {
  plugin: {
    name: 'auth',
    register: (server, options) => {
      const validate = createEntraTokenValidator(
        resolveEntraConfig(options?.entra ?? config.get('entra'))
      )

      server.auth.scheme('entra-bearer', () => ({
        authenticate: async (request, h) => {
          const match = bearerPattern.exec(request.headers.authorization ?? '')

          if (!match) {
            throw Boom.unauthorized(null, 'Bearer')
          }

          try {
            const principal = await validate(match[1])
            return h.authenticated({ credentials: principal })
          } catch (error) {
            request.logger.warn(
              { category: error.category ?? 'unexpected' },
              'Access token rejected'
            )
            throw Boom.unauthorized(null, 'Bearer')
          }
        }
      }))

      server.auth.strategy(authStrategy, 'entra-bearer')
    }
  }
}
