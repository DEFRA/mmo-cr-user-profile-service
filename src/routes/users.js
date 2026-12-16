import Joi from 'joi'

import { config } from '#/config.js'
import { authStrategy } from '#/plugins/auth.js'
import { apiError, v1FailAction } from '#/common/helpers/api-error.js'
import {
  HTTP_CREATED,
  HTTP_FORBIDDEN,
  HTTP_PRECONDITION_REQUIRED
} from '#/common/constants/http-status.js'
import { issueInvitation } from '#/services/invitations/invitationService.js'
import { requireStaffCapability } from '#/services/staff/staffAuthorisation.js'
import { toActorSnapshot } from '#/services/staff/staffService.js'
import {
  amendUser,
  createUser,
  getRequiredUser,
  listUsers,
  staleVersion,
  toUserRepresentation
} from '#/services/users/userService.js'
import { administrations } from '#/services/users/userValidation.js'
import { logError, logInfo } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'USER-PROFILE-API'
const LOG_ENTITY = 'USER'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

export const userCapabilities = {
  read: 'user-profile.users.read',
  readContact: 'user-profile.users.read-contact-details',
  manage: 'user-profile.users.manage',
  create: 'user-profile.users.create',
  amendLimited: 'user-profile.users.amend-limited'
}

const MAX_ID_LENGTH = 100
const MAX_SEARCH_LENGTH = 200
const MAX_PAGE_SIZE = 100
const userStatuses = ['created', 'invited', 'accepted', 'deactivated']
const sortValues = ['fullName', 'createdAt', 'status'].flatMap((field) => [
  field,
  `-${field}`
])

const repeatable = (schema) => Joi.array().items(schema).single()

const userIdParams = Joi.object({
  userId: Joi.string().max(MAX_ID_LENGTH).required()
})

const listQuery = Joi.object({
  s: Joi.string().trim().max(MAX_SEARCH_LENGTH).allow(''),
  status: repeatable(Joi.string().valid(...userStatuses)),
  assistedDigital: repeatable(Joi.boolean().truthy('yes').falsy('no')),
  administration: repeatable(Joi.string().valid(...administrations)),
  ids: Joi.string()
    .pattern(/^[A-Za-z0-9-]+(,[A-Za-z0-9-]+)*$/)
    .custom((value) => value.split(',')),
  notLinkedToVesselId: Joi.string().max(MAX_ID_LENGTH),
  view: Joi.string().valid('full', 'lookup'),
  page: Joi.number().integer().min(1),
  pageSize: Joi.number().integer().min(1).max(MAX_PAGE_SIZE),
  sort: Joi.string().valid(...sortValues)
})

const bodyObject = Joi.object().unknown(true).required()

export const protectedRoute = (capability, validate) => ({
  auth: authStrategy,
  ext: { onPostAuth: requireStaffCapability(capability) },
  validate: { ...validate, failAction: v1FailAction }
})

export const canSeeContact = (request) =>
  request.app.staff.capabilities.includes(userCapabilities.readContact)

export const withCaching = (response, restricted) =>
  restricted ? response : response.header('Cache-Control', 'no-store')

export const invitationContext = (request, actor) => ({
  notifier: request.server.app.invitationNotifier,
  expiryDays: config.get('invitations.expiryDays'),
  actor,
  logger: request.logger
})

export const etag = (version) => `"${version}"`

function parseIfMatch(header) {
  if (!header) {
    throw apiError(
      HTTP_PRECONDITION_REQUIRED,
      'PRECONDITION_REQUIRED',
      'An If-Match header is required'
    )
  }

  const match = /^(?:W\/)?"(\d+)"$/.exec(header.trim())
  if (!match) {
    throw staleVersion()
  }

  return Number(match[1])
}

export const users = [
  {
    method: 'POST',
    path: '/v1/users',
    options: protectedRoute(
      [userCapabilities.manage, userCapabilities.create],
      {
        payload: bodyObject
      }
    ),
    handler: async (request, h) => {
      try {
        const actor = toActorSnapshot(request.app.staff)
        let user = await createUser(request.db, request.payload, actor)

        if (user.email) {
          user = await issueInvitation(
            request.db,
            invitationContext(request, actor),
            user
          )
        }
        const representation = toUserRepresentation(user, {
          canSeeContact: canSeeContact(request)
        })

        logInfo({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'createUserHandler',
          message: SUCCESS,
          data: { statusCode: HTTP_CREATED },
          logger: request.logger
        })
        return withCaching(
          h
            .response(representation)
            .code(HTTP_CREATED)
            .header('Location', `/v1/users/${user.id}`)
            .header('ETag', etag(user.version)),
          !canSeeContact(request)
        )
      } catch (error) {
        logError({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'createUserHandler',
          message: FAILURE,
          error,
          logger: request.logger
        })
        throw error
      }
    }
  },
  {
    method: 'GET',
    path: '/v1/users',
    options: protectedRoute(userCapabilities.read, { query: listQuery }),
    handler: async (request, h) => {
      try {
        const result = await listUsers(request.db, request.query, {
          canSeeContact: canSeeContact(request)
        })

        logInfo({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'listUsersHandler',
          message: SUCCESS,
          logger: request.logger
        })
        return withCaching(h.response(result), !canSeeContact(request))
      } catch (error) {
        logError({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'listUsersHandler',
          message: FAILURE,
          error,
          logger: request.logger
        })
        throw error
      }
    }
  },
  {
    method: 'GET',
    path: '/v1/users/{userId}',
    options: protectedRoute(userCapabilities.read, { params: userIdParams }),
    handler: async (request, h) => {
      try {
        const user = await getRequiredUser(request.db, request.params.userId)

        logInfo({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'getUserHandler',
          message: SUCCESS,
          logger: request.logger
        })
        return withCaching(
          h
            .response(
              toUserRepresentation(user, {
                canSeeContact: canSeeContact(request)
              })
            )
            .header('ETag', etag(user.version)),
          !canSeeContact(request)
        )
      } catch (error) {
        logError({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'getUserHandler',
          message: FAILURE,
          error,
          logger: request.logger
        })
        throw error
      }
    }
  },
  {
    method: 'PATCH',
    path: '/v1/users/{userId}',
    options: protectedRoute(
      [userCapabilities.manage, userCapabilities.amendLimited],
      { params: userIdParams, payload: bodyObject }
    ),
    handler: async (request, h) => {
      try {
        const { capabilities } = request.app.staff

        // Restricted (FDST) amendment is undefined in the PRD (R-4.5): fail closed
        if (!capabilities.includes(userCapabilities.manage)) {
          throw apiError(
            HTTP_FORBIDDEN,
            'ROLE_NOT_PERMITTED',
            'Restricted amendment is not available for this role'
          )
        }

        const user = await amendUser(
          request.db,
          request.params.userId,
          request.payload,
          {
            expectedVersion: parseIfMatch(request.headers['if-match']),
            actor: toActorSnapshot(request.app.staff)
          }
        )

        logInfo({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'amendUserHandler',
          message: SUCCESS,
          logger: request.logger
        })
        return withCaching(
          h
            .response(
              toUserRepresentation(user, {
                canSeeContact: canSeeContact(request)
              })
            )
            .header('ETag', etag(user.version)),
          !canSeeContact(request)
        )
      } catch (error) {
        logError({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'amendUserHandler',
          message: FAILURE,
          error,
          logger: request.logger
        })
        throw error
      }
    }
  }
]
