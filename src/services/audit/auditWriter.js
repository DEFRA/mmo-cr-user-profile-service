import { randomUUID } from 'node:crypto'
import { logFailure } from '#/common/helpers/logging/log-failure.js'
import { logDebug, logInfo } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'AUDIT'
const LOG_ENTITY = 'AUDIT-EVENT'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

export const auditCollection = 'audit-events'

const recordTypes = new Set(['user', 'vessel', 'trip', 'service'])
const systemActorId = 'system'

const actionTexts = {
  USER_CREATED: 'User created',
  USER_DETAILS_AMENDED: 'User details amended',
  USER_DEACTIVATED: 'User deactivated',
  USER_REACTIVATED: 'User reactivated',
  USER_INVITATION_SENT: 'Invitation sent',
  USER_INVITATION_FAILED: 'Invitation could not be sent',
  USER_INVITATION_ACCEPTED: 'Invitation accepted',
  USER_INVITATION_REVOKED: 'Invitation revoked',
  VESSEL_ADDED_TO_USER: 'Vessel added to user',
  VESSEL_REMOVED_FROM_USER: 'Vessel removed from user',
  NOTE_ADDED: 'Note added',
  SERVICE_NOTICE_UPDATED: 'Service notice updated',
  SERVICE_NOTICE_CLEARED: 'Service notice cleared',
  ASSISTED_ACCESS_STARTED: 'Assisted access started',
  ASSISTED_ACCESS_ENDED: 'Assisted access ended',
  STAFF_PROVISIONED: 'Staff member provisioned',
  STAFF_ROLE_CHANGED: 'Staff roles changed'
}

const toActor = (performedBy) => ({
  kind:
    performedBy.id === systemActorId ? 'system' : (performedBy.kind ?? 'staff'),
  id: performedBy.id,
  displayName: performedBy.displayName,
  role: (performedBy.roles ?? []).join(', ') || null
})

/**
 * Loads the user context used to enrich events. Only the id, number and
 * display name are read; contact details never enter the audit log.
 */
export async function loadUserContexts(db, userIds) {
  try {
    const ids = [...new Set(userIds.filter(Boolean))]
    if (ids.length === 0) {
      return new Map()
    }

    const users = await db
      .collection('users')
      .find(
        { id: { $in: ids } },
        { projection: { _id: 0, id: 1, userNumber: 1, fullName: 1 } }
      )
      .toArray()

    logDebug({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'loadUserContexts',
      message: SUCCESS,
      data: { count: users.length }
    })
    return new Map(users.map((user) => [user.id, user]))
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'loadUserContexts',
      message: FAILURE,
      error
    })
    throw error
  }
}

const referenceDisplay = ({ type, recordId, userId, userContext, vessel }) =>
  type === 'user' && recordId === userId
    ? (userContext?.fullName ?? recordId)
    : (vessel?.pln ?? recordId)

const toSubjectUser = (userId, userContext) =>
  userId
    ? {
        id: userId,
        userNumber: userContext?.userNumber ?? null,
        displayName: userContext?.fullName ?? null
      }
    : null

function toVesselContext(vessel, subject, details) {
  const snapshot = details?.vesselSnapshot
  const vesselId = vessel?.id ?? subject?.vesselId ?? null

  return vesselId
    ? {
        id: vesselId,
        pln: vessel?.pln ?? snapshot?.pln ?? null,
        name: vessel?.name ?? snapshot?.name ?? null
      }
    : null
}

/**
 * Append-only audit write used by business operations, stored in the central
 * event schema (PRD U-8.1). A failed write propagates so the operation fails
 * rather than going unaudited. Events never carry contact details, tokens or
 * free text.
 */
export async function recordAuditEvent(
  db,
  {
    action,
    recordType,
    recordId,
    performedBy,
    subject = null,
    details = null,
    vessel = null
  }
) {
  try {
    const userId = subject?.userId ?? null
    const userContext = (await loadUserContexts(db, [userId])).get(userId)
    const type = recordTypes.has(recordType) ? recordType : 'service'

    await db.collection(auditCollection).insertOne({
      eventId: randomUUID(),
      occurredAt: new Date(),
      sourceService: 'user-profile',
      recordType: type,
      recordReference: {
        id: recordId,
        display: referenceDisplay({
          type,
          recordId,
          userId,
          userContext,
          vessel
        })
      },
      action: { code: action, text: actionTexts[action] ?? action },
      actor: toActor(performedBy),
      subjectUser: toSubjectUser(userId, userContext),
      vessel: toVesselContext(vessel, subject, details),
      details
    })
    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'recordAuditEvent',
      message: SUCCESS,
      data: { action }
    })
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'recordAuditEvent',
      message: FAILURE,
      error
    })
    throw error
  }
}
