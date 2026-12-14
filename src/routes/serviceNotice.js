import Joi from 'joi'

import {
  HTTP_NO_CONTENT,
  HTTP_NOT_MODIFIED
} from '#/common/constants/http-status.js'
import { toActorSnapshot } from '#/services/staff/staffService.js'
import {
  clearNotice,
  getNotice,
  noticeEtag,
  setNotice,
  toAdminNotice,
  toPublicNotice,
  validateNoticeMessage
} from '#/services/serviceNotice/serviceNoticeService.js'
import { protectedRoute } from '#/routes/users.js'

const CACHE_CONTROL = 'Cache-Control'
const NO_STORE = 'no-store'
const noticePath = '/v1/service-notice'
const writeCapability = 'user-profile.service-notice.write'
const PUBLIC_MAX_AGE_SECONDS = 60

const respond = (request, h, body, notice, cacheControl) => {
  const tag = noticeEtag(notice)
  const response =
    request.headers['if-none-match'] === tag
      ? h.response().code(HTTP_NOT_MODIFIED)
      : h.response(body)

  return response.header('ETag', tag).header(CACHE_CONTROL, cacheControl)
}

export const serviceNotice = [
  {
    method: 'GET',
    path: noticePath,
    options: { auth: false },
    handler: async (request, h) => {
      const notice = await getNotice(request.db)

      return respond(
        request,
        h,
        toPublicNotice(notice),
        notice,
        `public, max-age=${PUBLIC_MAX_AGE_SECONDS}`
      )
    }
  },
  {
    method: 'GET',
    path: `${noticePath}/admin`,
    options: protectedRoute(writeCapability, {}),
    handler: async (request, h) =>
      h
        .response(toAdminNotice(await getNotice(request.db)))
        .header(CACHE_CONTROL, NO_STORE)
  },
  {
    method: 'PUT',
    path: noticePath,
    options: protectedRoute(writeCapability, {
      payload: Joi.object({ message: Joi.any() }).required()
    }),
    handler: async (request, h) => {
      const message = validateNoticeMessage(request.payload.message)
      const notice = await setNotice(
        request.db,
        message,
        toActorSnapshot(request.app.staff)
      )

      return h.response(toAdminNotice(notice)).header(CACHE_CONTROL, NO_STORE)
    }
  },
  {
    method: 'DELETE',
    path: noticePath,
    options: protectedRoute(writeCapability, {}),
    handler: async (request, h) => {
      await clearNotice(request.db, toActorSnapshot(request.app.staff))

      return h.response().code(HTTP_NO_CONTENT)
    }
  }
]
