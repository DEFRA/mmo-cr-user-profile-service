import Joi from 'joi'

import { staffAuthStrategy } from '#/plugins/auth.js'
import { v1FailAction } from '#/common/helpers/api-error.js'
import { HTTP_CREATED } from '#/common/constants/http-status.js'
import { listAdminRoles } from '#/services/staff/adminRoleService.js'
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

const MAX_EMAIL_LENGTH = 254
const MAX_NAME_LENGTH = 200
const MAX_ROLES = 20
const MAX_PAGE_SIZE = 100
const DEFAULT_PAGE_SIZE = 20

const manageCapability = 'user-profile.staff.manage'

const roleKeys = Joi.array()
  .items(Joi.string().trim().min(1).max(100))
  .min(1)
  .max(MAX_ROLES)
  .required()
const idParams = Joi.object({ id: Joi.string().guid().required() })

const protectedRoute = (capability, validate) => ({
  auth: staffAuthStrategy,
  ext: { onPostAuth: requireStaffCapability(capability) },
  validate: { ...validate, failAction: v1FailAction }
})

// Any provisioned, active staff member (no specific capability)
const anyStaffRoute = {
  auth: staffAuthStrategy,
  ext: { onPostAuth: requireStaffCapability() }
}

export const staff = [
  {
    method: 'GET',
    path: '/v1/staff/me',
    options: anyStaffRoute,
    handler: (request) => {
      const { id, displayName, email, roles, capabilities } = request.app.staff

      return { id, displayName, email, roles, capabilities }
    }
  },
  {
    method: 'GET',
    path: '/v1/admin-roles',
    options: anyStaffRoute,
    handler: async (request) => {
      const includeCapabilities =
        request.app.staff.capabilities.includes(manageCapability)
      const roles = await listAdminRoles(request.db)

      return {
        items: roles.map(({ key, name, releaseStatus, capabilities }) => ({
          key,
          name,
          releaseStatus,
          ...(includeCapabilities ? { capabilities } : {})
        }))
      }
    }
  },
  {
    method: 'POST',
    path: '/v1/staff',
    options: protectedRoute(manageCapability, {
      payload: Joi.object({
        email: Joi.string().trim().email().max(MAX_EMAIL_LENGTH).required(),
        displayName: Joi.string().trim().min(1).max(MAX_NAME_LENGTH).required(),
        roleKeys
      })
    }),
    handler: async (request, h) => {
      const actor = toActorSnapshot(request.app.staff)
      const created = await createStaff(request.db, request.payload, actor)

      return h
        .response(toStaffRepresentation(created))
        .code(HTTP_CREATED)
        .header('Location', `/v1/staff/${created.id}`)
    }
  },
  {
    method: 'GET',
    path: '/v1/staff',
    options: protectedRoute(manageCapability, {
      query: Joi.object({
        page: Joi.number().integer().min(1).default(1),
        pageSize: Joi.number()
          .integer()
          .min(1)
          .max(MAX_PAGE_SIZE)
          .default(DEFAULT_PAGE_SIZE)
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
