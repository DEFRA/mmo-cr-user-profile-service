import Joi from 'joi'

import { authStrategy } from '#/plugins/auth.js'
import { v1FailAction } from '#/common/helpers/api-error.js'
import {
  HTTP_CREATED,
  HTTP_NO_CONTENT
} from '#/common/constants/http-status.js'
import {
  requireServiceCapability,
  serviceCapabilities
} from '#/services/auth/serviceAuthorisation.js'
import {
  createGrant,
  revokeGrant,
  validateGrant
} from '#/services/assistedAccess/assistedAccessService.js'
import { protectedRoute } from '#/routes/users.js'

const MAX_ID_LENGTH = 100
const CACHE_CONTROL = 'Cache-Control'
const NO_STORE = 'no-store'
const grantParams = Joi.object({
  grantId: Joi.string().max(MAX_ID_LENGTH).required()
})

export const assistedAccess = [
  {
    method: 'POST',
    path: '/v1/users/{userId}/assisted-access',
    options: protectedRoute('user-profile.assisted-access.create', {
      params: Joi.object({ userId: Joi.string().max(MAX_ID_LENGTH).required() })
    }),
    handler: async (request, h) => {
      const grant = await createGrant(
        request.db,
        request.params.userId,
        request.app.staff
      )

      return h
        .response(grant)
        .code(HTTP_CREATED)
        .header(CACHE_CONTROL, NO_STORE)
    }
  },
  {
    method: 'GET',
    path: '/v1/assisted-access/{grantId}',
    options: {
      auth: authStrategy,
      ext: {
        onPostAuth: requireServiceCapability(
          serviceCapabilities.assistedAccessRead
        )
      },
      validate: { params: grantParams, failAction: v1FailAction }
    },
    handler: async (request, h) => {
      const { body, maxAgeSeconds } = await validateGrant(
        request.db,
        request.params.grantId
      )

      return h
        .response(body)
        .header(
          CACHE_CONTROL,
          maxAgeSeconds > 0 ? `private, max-age=${maxAgeSeconds}` : NO_STORE
        )
    }
  },
  {
    method: 'DELETE',
    path: '/v1/assisted-access/{grantId}',
    options: protectedRoute(null, { params: grantParams }),
    handler: async (request, h) => {
      await revokeGrant(request.db, request.params.grantId, request.app.staff)

      return h.response().code(HTTP_NO_CONTENT)
    }
  }
]
