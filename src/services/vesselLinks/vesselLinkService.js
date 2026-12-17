import { randomUUID } from 'node:crypto'

import {
  HTTP_CONFLICT,
  MONGO_DUPLICATE_KEY,
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  HTTP_UNPROCESSABLE
} from '#/common/constants/http-status.js'
import { apiError } from '#/common/helpers/api-error.js'
import { recordAuditEvent } from '#/services/audit/auditWriter.js'
import { referenceDataUnavailable } from '#/services/referenceData/referenceDataClient.js'
import {
  getRequiredUser,
  usersCollection
} from '#/services/users/userService.js'
import { logFailure } from '#/common/helpers/logging/log-failure.js'
import { logInfo } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'VESSEL-LINK'
const LOG_ENTITY = 'VESSEL-LINK'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

export const vesselLinksCollection = 'vessel-links'
export const ownerRole = 'Owner (Nominee)'
export const skipperRole = 'Skipper (Master)'
export const linkRoles = [ownerRole, skipperRole]

// Names used by the Catch Recording role-definition contract
export const catchRecordRoleNames = {
  [ownerRole]: 'Owner',
  [skipperRole]: 'Skipper'
}

const DEFAULT_PAGE_SIZE = 10
const projection = { _id: 0 }

export async function createVesselLinkIndexes(db) {
  const links = db.collection(vesselLinksCollection)

  await links.createIndex({ id: 1 }, { unique: true })
  await links.createIndex({ userId: 1, vesselId: 1 }, { unique: true })
  await links.createIndex({ vesselId: 1, linkedAt: 1 })
}

export const toLinkRepresentation = (link) => ({
  id: link.id,
  userId: link.userId,
  vesselId: link.vesselId,
  role: link.role,
  linkedAt: link.linkedAt.toISOString(),
  linkedBy: link.linkedBy,
  vesselSnapshot: link.vesselSnapshot
})

function assertMayManage(capabilities, role, { manage, manageSkipper }) {
  if (capabilities.includes(manage)) {
    return
  }

  if (capabilities.includes(manageSkipper) && role === skipperRole) {
    return
  }

  throw apiError(
    HTTP_FORBIDDEN,
    'ROLE_NOT_PERMITTED',
    'This role is not permitted to manage this relationship'
  )
}

export async function resolveVessel(client, vesselId) {
  let vessel
  try {
    vessel = await client.getVessel(vesselId)
  } catch (error) {
    throw error?.output?.payload?.error ? error : referenceDataUnavailable()
  }

  const invalid = (code, message) =>
    apiError(HTTP_UNPROCESSABLE, code, message, [
      { field: 'vesselId', code, message }
    ])

  if (!vessel) {
    throw invalid('UNKNOWN_VESSEL', 'Select a vessel')
  }

  if (vessel.active === false) {
    throw invalid('VESSEL_INACTIVE', 'The selected vessel is not active')
  }

  return { name: vessel.name, pln: vessel.pln, rss: vessel.rss }
}

export async function createVesselLink(
  db,
  { userId, vesselId, role },
  { actor, capabilities, capabilityNames, referenceDataClient }
) {
  try {
    assertMayManage(capabilities, role, capabilityNames)

    const user = await getRequiredUser(db, userId)
    if (user.status === 'deactivated') {
      throw apiError(
        HTTP_CONFLICT,
        'USER_DEACTIVATED',
        'A deactivated user cannot be linked to a vessel'
      )
    }

    const vesselSnapshot = await resolveVessel(referenceDataClient, vesselId)
    const link = {
      id: randomUUID(),
      userId,
      vesselId,
      role,
      linkedAt: new Date(),
      linkedBy: actor,
      vesselSnapshot
    }

    try {
      await db.collection(vesselLinksCollection).insertOne({ ...link })
    } catch (error) {
      if (error?.code === MONGO_DUPLICATE_KEY) {
        throw apiError(
          HTTP_CONFLICT,
          'LINK_ALREADY_EXISTS',
          'The user is already linked to this vessel'
        )
      }
      throw error
    }

    await recordAuditEvent(db, {
      action: 'VESSEL_ADDED_TO_USER',
      recordType: 'user',
      recordId: link.userId,
      performedBy: actor,
      subject: { userId, vesselId },
      vessel: { id: vesselId, ...vesselSnapshot },
      details: { role, vesselSnapshot }
    })

    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'createVesselLink',
      message: SUCCESS
    })
    return link
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'createVesselLink',
      message: FAILURE,
      error
    })
    throw error
  }
}

export async function removeVesselLink(
  db,
  linkId,
  { actor, capabilities, capabilityNames }
) {
  try {
    const links = db.collection(vesselLinksCollection)
    const link = await links.findOne({ id: linkId }, { projection })

    if (!link) {
      throw apiError(HTTP_NOT_FOUND, 'LINK_NOT_FOUND', 'Link not found')
    }

    assertMayManage(capabilities, link.role, capabilityNames)

    const { deletedCount } = await links.deleteOne({ id: linkId })
    if (deletedCount === 0) {
      return
    }

    await recordAuditEvent(db, {
      action: 'VESSEL_REMOVED_FROM_USER',
      recordType: 'user',
      recordId: link.userId,
      performedBy: actor,
      subject: { userId: link.userId, vesselId: link.vesselId },
      vessel: { id: link.vesselId, ...link.vesselSnapshot },
      details: { role: link.role, vesselSnapshot: link.vesselSnapshot }
    })
    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'removeVesselLink',
      message: SUCCESS
    })
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'removeVesselLink',
      message: FAILURE,
      error
    })
    throw error
  }
}

export async function listVesselLinks(
  db,
  { userId, vesselId, page = 1, pageSize = DEFAULT_PAGE_SIZE }
) {
  const filter = {
    ...(userId ? { userId } : {}),
    ...(vesselId ? { vesselId } : {})
  }
  const links = db.collection(vesselLinksCollection)
  const [items, totalItems] = await Promise.all([
    links
      .find(filter, { projection })
      .sort({ linkedAt: 1, id: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .toArray(),
    links.countDocuments(filter)
  ])

  const embedUsers = Boolean(vesselId)
  const users = embedUsers
    ? await db
        .collection(usersCollection)
        .find(
          { id: { $in: items.map((item) => item.userId) } },
          {
            projection: { _id: 0, id: 1, userNumber: 1, fullName: 1, status: 1 }
          }
        )
        .toArray()
    : []
  const byId = new Map(users.map((user) => [user.id, user]))

  return {
    items: items.map((link) => ({
      ...toLinkRepresentation(link),
      ...(embedUsers ? { user: byId.get(link.userId) ?? null } : {})
    })),
    page,
    pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / pageSize)
  }
}

export async function findLinksForUser(db, userId) {
  return db
    .collection(vesselLinksCollection)
    .find({ userId }, { projection: { _id: 0, vesselId: 1, role: 1 } })
    .sort({ linkedAt: 1, id: 1 })
    .toArray()
}
