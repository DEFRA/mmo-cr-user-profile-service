import Joi from 'joi'

import { authStrategy } from '#/plugins/auth.js'
import { v1FailAction } from '#/common/helpers/api-error.js'
import { requireStaffCapability } from '#/services/staff/staffAuthorisation.js'
import {
  createStaff,
  deactivateStaff,
  getStaff,
  listStaff,
  reactivateStaff,
  replaceStaffRoles,
  toActorSnapshot,
  toStaffRepresentation
} from '#/services/staff/staffService.js'

const manageCapability = 'user-profile.staff.manage'

const roleKeys = Joi.array()
  .items(Joi.string().trim().min(1).max(100))
  .min(1)
  .max(20)
  .required()
const idParams = Joi.object({ id: Joi.string().guid().required() })

const protectedRoute = (capability, validate) => ({
  auth: authStrategy,
  ext: { onPostAuth: requireStaffCapability(capability) },
  validate: { ...validate, failAction: v1FailAction }
})

export const staff = [
  {
    method: 'POST',
    path: '/v1/staff',
    options: protectedRoute(manageCapability, {
      payload: Joi.object({
        email: Joi.string().trim().email().max(254).required(),
        displayName: Joi.string().trim().min(1).max(200).required(),
        roleKeys
      })
    }),
    handler: async (request, h) => {
      const actor = toActorSnapshot(request.app.staff)
      const created = await createStaff(request.db, request.payload, actor)

      return h
        .response(toStaffRepresentation(created))
        .code(201)
        .header('Location', `/v1/staff/${created.id}`)
    }
  },
  {
    method: 'GET',
    path: '/v1/staff',
    options: protectedRoute(manageCapability, {
      query: Joi.object({
        page: Joi.number().integer().min(1).default(1),
        pageSize: Joi.number().integer().min(1).max(100).default(20)
      })
    }),
    handler: async (request) => {
      const result = await listStaff(request.db, request.query)

      return { ...result, items: result.items.map(toStaffRepresentation) }
    }
  },
  {
    method: 'GET',
    path: '/v1/staff/{id}',
    options: protectedRoute(manageCapability, { params: idParams }),
    handler: async (request) =>
      toStaffRepresentation(await getStaff(request.db, request.params.id))
  },
  {
    method: 'PUT',
    path: '/v1/staff/{id}/roles',
    options: protectedRoute(manageCapability, {
      params: idParams,
      payload: Joi.object({ roleKeys })
    }),
    handler: async (request) =>
      toStaffRepresentation(
        await replaceStaffRoles(
          request.db,
          request.params.id,
          request.payload.roleKeys,
          toActorSnapshot(request.app.staff)
        )
      )
  },
  {
    method: 'POST',
    path: '/v1/staff/{id}/deactivation',
    options: protectedRoute(manageCapability, { params: idParams }),
    handler: async (request) =>
      toStaffRepresentation(
        await deactivateStaff(
          request.db,
          request.params.id,
          toActorSnapshot(request.app.staff)
        )
      )
  },
  {
    method: 'POST',
    path: '/v1/staff/{id}/reactivation',
    options: protectedRoute(manageCapability, { params: idParams }),
    handler: async (request) =>
      toStaffRepresentation(
        await reactivateStaff(
          request.db,
          request.params.id,
          toActorSnapshot(request.app.staff)
        )
      )
  }
]
