import Joi from 'joi'

import { authStrategy } from '#/plugins/auth.js'
import { apiError, v1FailAction } from '#/common/helpers/api-error.js'
import { HTTP_FORBIDDEN } from '#/common/constants/http-status.js'
import { toActorSnapshot } from '#/services/staff/staffService.js'
import {
  acceptInvitation,
  resendInvitation,
  revokeInvitation
} from '#/services/invitations/invitationService.js'
import {
  deactivateUser,
  reactivateUser,
  toUserRepresentation
} from '#/services/users/userService.js'
import {
  canSeeContact,
  etag,
  invitationContext,
  protectedRoute,
  userCapabilities,
  withCaching
} from '#/routes/users.js'

const MAX_ID_LENGTH = 100
const MIN_TOKEN_LENGTH = 20
const MAX_TOKEN_LENGTH = 200

const capabilities = {
  ...userCapabilities,
  deactivate: 'user-profile.users.deactivate',
  deactivateLimited: 'user-profile.users.deactivate-limited'
}

const userIdParams = Joi.object({
  userId: Joi.string().max(MAX_ID_LENGTH).required()
})

const respondWithUser = (request, h, user) =>
  withCaching(
    h
      .response(
        toUserRepresentation(user, { canSeeContact: canSeeContact(request) })
      )
      .header('ETag', etag(user.version)),
    !canSeeContact(request)
  )

const staffActor = (request) => toActorSnapshot(request.app.staff)

export const userLifecycle = [
  {
    method: 'POST',
    path: '/v1/users/{userId}/deactivation',
    options: protectedRoute(
      [capabilities.deactivate, capabilities.deactivateLimited],
      { params: userIdParams }
    ),
    handler: async (request, h) => {
      // Restricted (FDST) deactivation is undefined in the PRD (R-4.5): fail closed
      if (!request.app.staff.capabilities.includes(capabilities.deactivate)) {
        throw apiError(
          HTTP_FORBIDDEN,
          'ROLE_NOT_PERMITTED',
          'Restricted deactivation is not available for this role'
        )
      }

      return respondWithUser(
        request,
        h,
        await deactivateUser(request.db, request.params.userId, {
          actor: staffActor(request)
        })
      )
    }
  },
  {
    method: 'POST',
    path: '/v1/users/{userId}/reactivation',
    options: protectedRoute(capabilities.deactivate, {
      params: userIdParams
    }),
    handler: async (request, h) =>
      respondWithUser(
        request,
        h,
        await reactivateUser(request.db, request.params.userId, {
          actor: staffActor(request)
        })
      )
  },
  {
    method: 'POST',
    path: '/v1/users/{userId}/invitations',
    options: protectedRoute(capabilities.manage, { params: userIdParams }),
    handler: async (request, h) =>
      respondWithUser(
        request,
        h,
        await resendInvitation(
          request.db,
          request.params.userId,
          invitationContext(request, staffActor(request))
        )
      )
  },
  {
    method: 'POST',
    path: '/v1/users/{userId}/invitations/revoke',
    options: protectedRoute(capabilities.manage, { params: userIdParams }),
    handler: async (request, h) =>
      respondWithUser(
        request,
        h,
        await revokeInvitation(request.db, request.params.userId, {
          actor: staffActor(request)
        })
      )
  },
  {
    method: 'POST',
    path: '/v1/invitations/accept',
    options: {
      auth: authStrategy,
      validate: {
        payload: Joi.object({
          token: Joi.string()
            .min(MIN_TOKEN_LENGTH)
            .max(MAX_TOKEN_LENGTH)
            .required()
        }).required(),
        failAction: v1FailAction
      }
    },
    handler: async (request) => {
      const { kind, subjectId } = request.auth.credentials

      if (kind !== 'user') {
        throw apiError(HTTP_FORBIDDEN, 'FORBIDDEN', 'User access is required')
      }

      const user = await acceptInvitation(request.db, {
        token: request.payload.token,
        subjectId
      })

      return { id: user.id, userNumber: user.userNumber, status: user.status }
    }
  }
]
