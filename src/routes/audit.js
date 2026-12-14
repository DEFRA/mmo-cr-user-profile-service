import Joi from 'joi'

import { authStrategy } from '#/plugins/auth.js'
import { apiError, v1FailAction } from '#/common/helpers/api-error.js'
import { HTTP_BAD_REQUEST } from '#/common/constants/http-status.js'
import {
  MAX_BATCH_SIZE,
  buildAuditFilter,
  ingestAuditEvents,
  queryAuditEvents,
  userHistory,
  vesselHistory
} from '#/services/audit/auditService.js'
import {
  requireServiceCapability,
  serviceCapabilities
} from '#/services/auth/serviceAuthorisation.js'
import { protectedRoute, userCapabilities } from '#/routes/users.js'

const CACHE_CONTROL = 'Cache-Control'
const NO_STORE = 'no-store'
const HTTP_ACCEPTED = 202
const HTTP_MULTI_STATUS = 207
const MAX_ID_LENGTH = 100
const MAX_PAGE_SIZE = 100
const USER_HISTORY_PAGE_SIZE = 10
const VESSEL_HISTORY_PAGE_SIZE = 5
const MAX_SEARCH_LENGTH = 200
const MAX_DATE_LENGTH = 10

const auditRead = 'user-profile.audit.read'

const paging = {
  page: Joi.number().integer().min(1),
  pageSize: Joi.number().integer().min(1).max(MAX_PAGE_SIZE)
}

const repeatable = (schema) => Joi.array().items(schema).single()

export const audit = [
  {
    method: 'POST',
    path: '/v1/audit-events',
    options: {
      auth: authStrategy,
      ext: {
        onPostAuth: requireServiceCapability(serviceCapabilities.auditWrite)
      },
      validate: {
        // Events are validated individually in the service for per-event results
        payload: Joi.object({
          events: Joi.array().items(Joi.object()).min(1).max(MAX_BATCH_SIZE)
        })
          .unknown(true)
          .required(),
        failAction: v1FailAction
      }
    },
    handler: async (request, h) => {
      const { payload } = request
      const events = Array.isArray(payload.events) ? payload.events : [payload]
      const results = await ingestAuditEvents(request.db, events)
      const rejected = results.some(({ status }) => status === 'rejected')

      return h
        .response({ results })
        .code(rejected ? HTTP_MULTI_STATUS : HTTP_ACCEPTED)
    }
  },
  {
    method: 'GET',
    path: '/v1/audit-events',
    options: protectedRoute(auditRead, {
      query: Joi.object({
        s: Joi.string().trim().max(MAX_SEARCH_LENGTH).allow(''),
        from: Joi.string().max(MAX_DATE_LENGTH),
        to: Joi.string().max(MAX_DATE_LENGTH),
        performedBy: Joi.string().trim().max(MAX_SEARCH_LENGTH).allow(''),
        recordType: repeatable(
          Joi.string().valid('user', 'vessel', 'trip', 'service')
        ),
        ...paging
      })
    }),
    handler: async (request, h) => {
      const filter = buildAuditFilter(request.query)

      if (!filter) {
        throw apiError(
          HTTP_BAD_REQUEST,
          'INVALID_DATE',
          'from and to must be valid ISO dates (YYYY-MM-DD)'
        )
      }

      return h
        .response(await queryAuditEvents(request.db, filter, request.query))
        .header(CACHE_CONTROL, NO_STORE)
    }
  },
  {
    method: 'GET',
    path: '/v1/users/{userId}/history',
    options: protectedRoute(userCapabilities.read, {
      params: Joi.object({
        userId: Joi.string().max(MAX_ID_LENGTH).required()
      }),
      query: Joi.object(paging)
    }),
    handler: async (request, h) =>
      h
        .response(
          await userHistory(request.db, request.params.userId, {
            pageSize: USER_HISTORY_PAGE_SIZE,
            ...request.query
          })
        )
        .header(CACHE_CONTROL, NO_STORE)
  },
  {
    method: 'GET',
    path: '/v1/vessels/{vesselId}/history',
    options: protectedRoute(auditRead, {
      params: Joi.object({
        vesselId: Joi.string().max(MAX_ID_LENGTH).required()
      }),
      query: Joi.object(paging)
    }),
    handler: async (request, h) =>
      h
        .response(
          await vesselHistory(request.db, request.params.vesselId, {
            pageSize: VESSEL_HISTORY_PAGE_SIZE,
            ...request.query
          })
        )
        .header(CACHE_CONTROL, NO_STORE)
  }
]
