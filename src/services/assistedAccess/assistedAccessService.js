import { randomUUID } from 'node:crypto'

import {
  HTTP_CONFLICT,
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  HTTP_SERVICE_UNAVAILABLE,
  MONGO_DUPLICATE_KEY
} from '#/common/constants/http-status.js'
import { apiError } from '#/common/helpers/api-error.js'
import { config } from '#/config.js'
import { recordAuditEvent } from '#/services/audit/auditWriter.js'
import { toActorSnapshot } from '#/services/staff/staffService.js'
import { getRequiredUser } from '#/services/users/userService.js'
import { logFailure } from '#/common/helpers/logging/log-failure.js'
import { logDebug, logInfo } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'ASSISTED-ACCESS'
const LOG_ENTITY = 'GRANT'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

export const grantsCollection = 'assistedAccessGrants'
const MS_PER_MINUTE = 60_000
const MS_PER_SECOND = 1000
const RETAIN_AFTER_EXPIRY_SECONDS = 2_592_000 // 30 days
const MAX_CACHE_SECONDS = 60
const SERVICE_MANAGER_KEY = 'service-manager'

export async function createAssistedAccessIndexes(db) {
  const grants = db.collection(grantsCollection)

  await grants.createIndex({ grantId: 1 }, { unique: true })
  // One active grant per staff-user pair
  await grants.createIndex(
    { staffId: 1, userId: 1 },
    { unique: true, partialFilterExpression: { status: 'active' } }
  )
  await grants.createIndex(
    { expiresAt: 1 },
    { expireAfterSeconds: RETAIN_AFTER_EXPIRY_SECONDS }
  )
}

const effectiveStatus = (grant, now) => {
  if (grant.status === 'revoked') {
    return 'revoked'
  }

  return grant.expiresAt.getTime() <= now.getTime() ? 'expired' : 'active'
}

export function buildLaunchUrl(grantId) {
  const base = config.get('assistedAccess.launchUrl')

  if (!base) {
    throw apiError(
      HTTP_SERVICE_UNAVAILABLE,
      'ASSISTED_ACCESS_UNAVAILABLE',
      'Assisted access is not configured'
    )
  }

  const url = new URL(base)
  url.searchParams.set('grantId', grantId)

  return url.toString()
}

const staffRole = (staff) => staff.roles?.[0]?.name ?? null

const toGrantDocument = (grantId, staff, user, now) => ({
  grantId,
  staffId: staff.id,
  staffDisplayName: staff.displayName,
  staffRole: staffRole(staff),
  userId: user.id,
  userDisplayName: user.fullName,
  status: 'active',
  createdAt: now,
  expiresAt: new Date(
    now.getTime() + config.get('assistedAccess.lifetimeMinutes') * MS_PER_MINUTE
  )
})

const audit = (db, action, staff, grant, details) =>
  recordAuditEvent(db, {
    action,
    recordType: 'user',
    recordId: grant.userId,
    performedBy: toActorSnapshot(staff),
    subject: { userId: grant.userId },
    details: { grantId: grant.grantId, ...details }
  })

async function revokePreviousGrants(db, staff, userId, now) {
  const previous = await db
    .collection(grantsCollection)
    .find({ staffId: staff.id, userId, status: 'active' })
    .toArray()

  if (previous.length === 0) {
    return
  }

  await db
    .collection(grantsCollection)
    .updateMany(
      { grantId: { $in: previous.map((grant) => grant.grantId) } },
      { $set: { status: 'revoked', endedAt: now } }
    )

  for (const grant of previous) {
    if (effectiveStatus({ ...grant, status: 'active' }, now) === 'active') {
      await audit(db, 'ASSISTED_ACCESS_ENDED', staff, grant, {
        reason: 'replaced'
      })
    }
  }
}

/** Creates a grant, replacing any active grant the same staff member holds for the user. */
export async function createGrant(db, userId, staff) {
  try {
    const user = await getRequiredUser(db, userId)

    if (user.status === 'deactivated') {
      throw apiError(
        HTTP_CONFLICT,
        'USER_DEACTIVATED',
        'Assisted access cannot be started for a deactivated user'
      )
    }

    const grantId = randomUUID()
    // Fail closed before persisting anything when no launch address is configured
    const launchUrl = buildLaunchUrl(grantId)
    const now = new Date()
    const grant = toGrantDocument(grantId, staff, user, now)

    await revokePreviousGrants(db, staff, userId, now)

    try {
      await db.collection(grantsCollection).insertOne({ ...grant })
    } catch (error) {
      if (error.code === MONGO_DUPLICATE_KEY) {
        throw apiError(
          HTTP_CONFLICT,
          'ASSISTED_ACCESS_CONFLICT',
          'Another assisted access request is in progress; try again'
        )
      }
      throw error
    }

    await audit(db, 'ASSISTED_ACCESS_STARTED', staff, grant, {
      expiresAt: grant.expiresAt.toISOString()
    })

    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'createGrant',
      message: SUCCESS
    })
    return {
      grantId,
      expiresAt: grant.expiresAt.toISOString(),
      user: { id: user.id, fullName: user.fullName },
      launchUrl
    }
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'createGrant',
      message: FAILURE,
      error
    })
    throw error
  }
}

async function getRequiredGrant(db, grantId) {
  const grant = await db
    .collection(grantsCollection)
    .findOne({ grantId }, { projection: { _id: 0 } })

  if (!grant) {
    throw apiError(HTTP_NOT_FOUND, 'GRANT_NOT_FOUND', 'Grant not found')
  }

  return grant
}

/** Validation view for the Catch Recording Service (service credential only). */
export async function validateGrant(db, grantId, { now = new Date() } = {}) {
  try {
    const grant = await getRequiredGrant(db, grantId)
    const user = await getRequiredUser(db, grant.userId)
    // A deactivated user can no longer be acted for
    const status =
      user.status === 'deactivated' ? 'revoked' : effectiveStatus(grant, now)
    const secondsLeft = Math.floor(
      (grant.expiresAt.getTime() - now.getTime()) / MS_PER_SECOND
    )

    logDebug({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'validateGrant',
      message: SUCCESS,
      data: { status }
    })
    return {
      body: {
        grantId,
        status,
        staff: {
          id: grant.staffId,
          displayName: grant.staffDisplayName,
          role: grant.staffRole
        },
        user: { id: grant.userId, displayName: grant.userDisplayName },
        expiresAt: grant.expiresAt.toISOString()
      },
      maxAgeSeconds:
        status === 'active' ? Math.min(MAX_CACHE_SECONDS, secondsLeft) : 0
    }
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'validateGrant',
      message: FAILURE,
      error
    })
    throw error
  }
}

/** Ends a grant early: the staff member who created it, or a Service Manager. */
export async function revokeGrant(
  db,
  grantId,
  staff,
  { now = new Date() } = {}
) {
  try {
    const grant = await getRequiredGrant(db, grantId)
    const isOwner = grant.staffId === staff.id
    const isManager = staff.roles.some(
      (role) => role.key === SERVICE_MANAGER_KEY
    )

    if (!isOwner && !isManager) {
      throw apiError(
        HTTP_FORBIDDEN,
        'FORBIDDEN',
        'Only the staff member who started the grant or a Service Manager can end it'
      )
    }

    if (effectiveStatus(grant, now) !== 'active') {
      return
    }

    const { modifiedCount } = await db
      .collection(grantsCollection)
      .updateOne(
        { grantId, status: 'active' },
        { $set: { status: 'revoked', endedAt: now } }
      )

    if (modifiedCount === 1) {
      await audit(db, 'ASSISTED_ACCESS_ENDED', staff, grant, {
        reason: 'revoked'
      })
    }
    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'revokeGrant',
      message: SUCCESS
    })
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'revokeGrant',
      message: FAILURE,
      error
    })
    throw error
  }
}
