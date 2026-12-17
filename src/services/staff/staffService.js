import { randomUUID } from 'node:crypto'

import { apiError } from '#/common/helpers/api-error.js'
import {
  HTTP_CONFLICT,
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  HTTP_UNPROCESSABLE,
  MONGO_DUPLICATE_KEY
} from '#/common/constants/http-status.js'
import { recordAuditEvent } from '#/services/audit/auditWriter.js'
import {
  findAdminRolesByKeys,
  unionCapabilities
} from '#/services/staff/adminRoleService.js'
import { logFailure } from '#/common/helpers/logging/log-failure.js'
import { logDebug, logInfo } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'STAFF-ADMIN'
const LOG_ENTITY = 'STAFF'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

const collectionName = 'staff'
const projection = { _id: 0 }
const systemActor = { id: 'system', displayName: 'System', roles: [] }

const normaliseEmail = (email) => email.trim().toLowerCase()

export async function createStaffIndexes(db) {
  const staff = db.collection(collectionName)

  await staff.createIndex({ email: 1 }, { unique: true })
  await staff.createIndex(
    { 'identity.subjectId': 1 },
    {
      unique: true,
      partialFilterExpression: { 'identity.subjectId': { $type: 'string' } }
    }
  )
  await staff.createIndex({ displayName: 1, id: 1 })
  await staff.createIndex({ id: 1 }, { unique: true })
}

export function toStaffRepresentation(staff) {
  return {
    id: staff.id,
    displayName: staff.displayName,
    email: staff.email,
    roleKeys: staff.roleKeys,
    status: staff.status,
    identityLinkedAt: staff.identity?.linkedAt ?? null,
    createdAt: staff.createdAt,
    updatedAt: staff.updatedAt
  }
}

export const toActorSnapshot = (staff) => ({
  id: staff.id,
  displayName: staff.displayName,
  roles: staff.roles.map((role) => role.name)
})

function validationError(code, message) {
  return apiError(
    HTTP_UNPROCESSABLE,
    'VALIDATION_FAILED',
    'The request is not valid',
    [{ field: 'roleKeys', code, message }]
  )
}

async function assertRoleKeysAreValid(db, roleKeys) {
  if (new Set(roleKeys).size !== roleKeys.length) {
    throw validationError('DUPLICATE_ROLE', 'Role keys must be unique')
  }

  const roles = await findAdminRolesByKeys(db, roleKeys)

  if (roles.length !== roleKeys.length) {
    throw validationError('UNKNOWN_ROLE', 'One or more role keys are unknown')
  }
}

async function getRequiredStaff(db, id) {
  const staff = await db
    .collection(collectionName)
    .findOne({ id }, { projection })

  if (!staff) {
    throw apiError(HTTP_NOT_FOUND, 'STAFF_NOT_FOUND', 'Staff member not found')
  }

  return staff
}

/**
 * Resolves a verified staff token to a locally provisioned, active staff
 * principal with the deduplicated union of capabilities across assigned roles.
 * Capabilities are never taken from token claims.
 */
async function findStaffPrincipal(db, { subjectId, email }) {
  const collection = db.collection(collectionName)
  let staff = await collection.findOne(
    { 'identity.subjectId': subjectId },
    { projection }
  )

  if (!staff && email) {
    // First sign-in: link a pre-provisioned record (matched by email) to the subject id
    try {
      staff = await collection.findOneAndUpdate(
        { email: normaliseEmail(email), identity: null },
        { $set: { identity: { subjectId, linkedAt: new Date() } } },
        { returnDocument: 'after', projection }
      )
    } catch (error) {
      if (error.code !== MONGO_DUPLICATE_KEY) {
        throw error
      }
    }
  }

  if (!staff) {
    throw apiError(
      HTTP_FORBIDDEN,
      'STAFF_NOT_PROVISIONED',
      'The signed-in user is not provisioned as staff'
    )
  }

  if (staff.status !== 'active') {
    throw apiError(
      HTTP_FORBIDDEN,
      'STAFF_DEACTIVATED',
      'The staff account has been deactivated'
    )
  }

  const roles = await findAdminRolesByKeys(db, staff.roleKeys)

  return {
    id: staff.id,
    displayName: staff.displayName,
    email: staff.email,
    roleKeys: staff.roleKeys,
    roles: roles.map(({ key, name }) => ({ key, name })),
    capabilities: unionCapabilities(roles)
  }
}

export async function resolveStaffPrincipal(db, principal) {
  try {
    const staff = await findStaffPrincipal(db, principal)
    logDebug({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'resolveStaffPrincipal',
      message: SUCCESS
    })
    return staff
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'resolveStaffPrincipal',
      message: FAILURE,
      error
    })
    throw error
  }
}

export async function createStaff(
  db,
  { email, displayName, roleKeys },
  actor = systemActor
) {
  try {
    await assertRoleKeysAreValid(db, roleKeys)

    const now = new Date()
    const staff = {
      id: randomUUID(),
      displayName: displayName.trim(),
      email: normaliseEmail(email),
      roleKeys,
      status: 'active',
      identity: null,
      createdAt: now,
      updatedAt: now
    }

    try {
      await db.collection(collectionName).insertOne({ ...staff })
    } catch (error) {
      if (error.code === MONGO_DUPLICATE_KEY) {
        throw apiError(
          HTTP_CONFLICT,
          'ALREADY_IN_USE',
          'This email address is already registered',
          [
            {
              field: 'email',
              code: 'ALREADY_IN_USE',
              message: 'Already in use'
            }
          ]
        )
      }
      throw error
    }

    await recordAuditEvent(db, {
      action: 'STAFF_PROVISIONED',
      recordType: 'staff',
      recordId: staff.id,
      performedBy: actor,
      subject: { staffId: staff.id, roleKeys }
    })

    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'createStaff',
      message: SUCCESS
    })
    return staff
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'createStaff',
      message: FAILURE,
      error
    })
    throw error
  }
}

export async function listStaff(db, { page, pageSize }) {
  const collection = db.collection(collectionName)
  const [items, totalItems] = await Promise.all([
    collection
      .find({}, { projection, maxTimeMS: 2000 })
      .sort({ displayName: 1, id: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .toArray(),
    collection.countDocuments({}, { maxTimeMS: 2000 })
  ])

  return {
    items,
    page,
    pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / pageSize)
  }
}

export const getStaff = getRequiredStaff

function assertNotSelf(actor, id) {
  if (actor.id === id) {
    throw apiError(
      HTTP_CONFLICT,
      'SELF_CHANGE_NOT_ALLOWED',
      'Staff cannot change their own roles or deactivate themselves'
    )
  }
}

export async function replaceStaffRoles(db, id, roleKeys, actor) {
  try {
    assertNotSelf(actor, id)
    const existing = await getRequiredStaff(db, id)
    await assertRoleKeysAreValid(db, roleKeys)

    const updated = await db
      .collection(collectionName)
      .findOneAndUpdate(
        { id },
        { $set: { roleKeys, updatedAt: new Date() } },
        { returnDocument: 'after', projection }
      )

    await recordAuditEvent(db, {
      action: 'STAFF_ROLE_CHANGED',
      recordType: 'staff',
      recordId: id,
      performedBy: actor,
      subject: { staffId: id, previousRoleKeys: existing.roleKeys, roleKeys }
    })

    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'replaceStaffRoles',
      message: SUCCESS
    })
    return updated
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'replaceStaffRoles',
      message: FAILURE,
      error
    })
    throw error
  }
}

async function changeStatus(db, id, actor, { from, to, action }) {
  try {
    assertNotSelf(actor, id)

    // Guarded atomic update: only the expected current status transitions
    const updated = await db
      .collection(collectionName)
      .findOneAndUpdate(
        { id, status: from },
        { $set: { status: to, updatedAt: new Date() } },
        { returnDocument: 'after', projection }
      )

    if (!updated) {
      await getRequiredStaff(db, id)
      throw apiError(
        HTTP_CONFLICT,
        'INVALID_STATE',
        `Staff member is not ${from}`
      )
    }

    await recordAuditEvent(db, {
      action,
      recordType: 'staff',
      recordId: id,
      performedBy: actor,
      subject: { staffId: id }
    })

    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'changeStatus',
      message: SUCCESS
    })
    return updated
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'changeStatus',
      message: FAILURE,
      error
    })
    throw error
  }
}

export const deactivateStaff = (db, id, actor) =>
  changeStatus(db, id, actor, {
    from: 'active',
    to: 'deactivated',
    action: 'STAFF_DEACTIVATED'
  })

export const reactivateStaff = (db, id, actor) =>
  changeStatus(db, id, actor, {
    from: 'deactivated',
    to: 'active',
    action: 'STAFF_REACTIVATED'
  })

/**
 * Idempotently provisions the initial Service Manager(s) from configuration
 * (JSON array of { email, displayName }). Existing emails are left untouched.
 */
export async function seedInitialServiceManagers(db, rawConfig) {
  const entries = JSON.parse(rawConfig || '[]')

  if (!Array.isArray(entries)) {
    throw new TypeError('INITIAL_SERVICE_MANAGERS must be a JSON array')
  }

  entries.forEach((entry) => {
    if (
      typeof entry?.email !== 'string' ||
      typeof entry?.displayName !== 'string'
    ) {
      throw new TypeError(
        'INITIAL_SERVICE_MANAGERS entries need email and displayName'
      )
    }
  })

  await Promise.all(
    entries.map(async (entry) => {
      const exists = await db
        .collection(collectionName)
        .countDocuments({ email: normaliseEmail(entry.email) }, { limit: 1 })

      if (!exists) {
        await createStaff(
          db,
          { ...entry, roleKeys: ['service-manager'] },
          systemActor
        )
      }
    })
  )
}

/**
 * Read-only staff lookup for the existing role-lookup endpoints. Matches by
 * the stored identity subject id only (no first-sign-in linking, no side
 * effects). Returns null for an unknown subject.
 */
export async function lookupStaffBySubject(db, subjectId) {
  const staff = await db
    .collection(collectionName)
    .findOne({ 'identity.subjectId': subjectId }, { projection })

  if (!staff) {
    return null
  }

  if (staff.status !== 'active') {
    return {
      id: staff.id,
      displayName: staff.displayName,
      status: staff.status,
      roles: [],
      capabilities: []
    }
  }

  const roles = await findAdminRolesByKeys(db, staff.roleKeys)

  return {
    id: staff.id,
    displayName: staff.displayName,
    status: staff.status,
    roles,
    capabilities: unionCapabilities(roles)
  }
}
