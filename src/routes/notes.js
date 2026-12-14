import Joi from 'joi'

import { apiError } from '#/common/helpers/api-error.js'
import {
  HTTP_CREATED,
  HTTP_FORBIDDEN,
  HTTP_OK
} from '#/common/constants/http-status.js'
import { toActorSnapshot } from '#/services/staff/staffService.js'
import {
  createNote,
  listNotes,
  subjectTypes,
  toNoteRepresentation
} from '#/services/notes/noteService.js'
import { protectedRoute, userCapabilities } from '#/routes/users.js'

const MAX_ID_LENGTH = 100
const MAX_PAGE_SIZE = 100
const MAX_KEY_LENGTH = 128

const capabilities = {
  read: 'user-profile.notes.read',
  write: 'user-profile.notes.write'
}

const subject = {
  subjectType: Joi.string()
    .valid(...subjectTypes)
    .required(),
  subjectId: Joi.string().trim().max(MAX_ID_LENGTH).required()
}

const idempotencyHeader = Joi.string()
  .pattern(/^[A-Za-z0-9._:-]+$/)
  .max(MAX_KEY_LENGTH)

export const notes = [
  {
    method: 'GET',
    path: '/v1/notes',
    options: protectedRoute(capabilities.read, {
      query: Joi.object({
        ...subject,
        page: Joi.number().integer().min(1),
        pageSize: Joi.number().integer().min(1).max(MAX_PAGE_SIZE)
      })
    }),
    handler: async (request, h) => {
      // User notes additionally need access to users (PRD U-6.2)
      if (
        request.query.subjectType === 'user' &&
        !request.app.staff.capabilities.includes(userCapabilities.read)
      ) {
        throw apiError(
          HTTP_FORBIDDEN,
          'INSUFFICIENT_CAPABILITY',
          'The staff member does not have the required capability'
        )
      }

      return h
        .response(await listNotes(request.db, request.query))
        .header('Cache-Control', 'no-store')
    }
  },
  {
    method: 'POST',
    path: '/v1/notes',
    options: protectedRoute(capabilities.write, {
      headers: Joi.object({ 'idempotency-key': idempotencyHeader }).unknown(
        true
      ),
      payload: Joi.object({ ...subject, text: Joi.any() }).required()
    }),
    handler: async (request, h) => {
      const { note, created } = await createNote(request.db, request.payload, {
        actor: toActorSnapshot(request.app.staff),
        idempotencyKey: request.headers['idempotency-key'] ?? null,
        referenceDataClient: request.server.app.referenceDataClient
      })

      return h
        .response(toNoteRepresentation(note))
        .code(created ? HTTP_CREATED : HTTP_OK)
        .header('Cache-Control', 'no-store')
    }
  }
]
