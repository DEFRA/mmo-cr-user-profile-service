import Joi from 'joi'

import {
  HTTP_CREATED,
  HTTP_NO_CONTENT
} from '#/common/constants/http-status.js'
import { toActorSnapshot } from '#/services/staff/staffService.js'
import {
  createVesselLink,
  linkRoles,
  listVesselLinks,
  removeVesselLink,
  toLinkRepresentation
} from '#/services/vesselLinks/vesselLinkService.js'
import { protectedRoute, userCapabilities } from '#/routes/users.js'

const MAX_ID_LENGTH = 100
const MAX_PAGE_SIZE = 100

const capabilityNames = {
  manage: 'user-profile.vessel-links.manage',
  manageSkipper: 'user-profile.vessel-links.manage-skipper'
}

const id = Joi.string().max(MAX_ID_LENGTH)

const context = (request) => ({
  actor: toActorSnapshot(request.app.staff),
  capabilities: request.app.staff.capabilities,
  capabilityNames,
  referenceDataClient: request.server.app.referenceDataClient
})

export const vesselLinks = [
  {
    method: 'POST',
    path: '/v1/vessel-links',
    options: protectedRoute(Object.values(capabilityNames), {
      payload: Joi.object({
        userId: id.required(),
        vesselId: id.required(),
        role: Joi.string()
          .valid(...linkRoles)
          .required()
      }).required()
    }),
    handler: async (request, h) => {
      const link = await createVesselLink(
        request.db,
        request.payload,
        context(request)
      )

      return h.response(toLinkRepresentation(link)).code(HTTP_CREATED)
    }
  },
  {
    method: 'GET',
    path: '/v1/vessel-links',
    options: protectedRoute(userCapabilities.read, {
      query: Joi.object({
        userId: id,
        vesselId: id,
        page: Joi.number().integer().min(1),
        pageSize: Joi.number().integer().min(1).max(MAX_PAGE_SIZE)
      }).or('userId', 'vesselId')
    }),
    handler: async (request, h) =>
      h
        .response(await listVesselLinks(request.db, request.query))
        .header('Cache-Control', 'no-store')
  },
  {
    method: 'DELETE',
    path: '/v1/vessel-links/{linkId}',
    options: protectedRoute(Object.values(capabilityNames), {
      params: Joi.object({ linkId: id.required() })
    }),
    handler: async (request, h) => {
      await removeVesselLink(
        request.db,
        request.params.linkId,
        context(request)
      )

      return h.response().code(HTTP_NO_CONTENT)
    }
  }
]
