import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { apiError } from '#/common/helpers/api-error.js'
import {
  HTTP_CONFLICT,
  HTTP_GONE,
  HTTP_NOT_FOUND,
  HTTP_UNPROCESSABLE,
  MONGO_DUPLICATE_KEY
} from '#/common/constants/http-status.js'
import { recordAuditEvent } from '#/services/audit/auditWriter.js'
import {
  getRequiredUser,
  usersCollection
} from '#/services/users/userService.js'
import { logFailure } from '#/common/helpers/logging/log-failure.js'
import { logInfo } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'INVITATION'
const LOG_ENTITY = 'INVITATION'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

const logContext = (fn, message) => ({
  journey: LOG_JOURNEY,
  entity: LOG_ENTITY,
  fn,
  message
})

export const invitationsCollection = 'invitations'
const projection = { _id: 0 }
const TOKEN_BYTES = 32
const MS_PER_DAY = 86_400_000
const identityProvider = 'entra-external-id'

const hashToken = (token) => createHash('sha256').update(token).digest('hex')

export async function createInvitationIndexes(db) {
  const invitations = db.collection(invitationsCollection)

  await invitations.createIndex({ tokenHash: 1 }, { unique: true })
  await invitations.createIndex({ userId: 1, status: 1 })
}

const invitationState = (invitation) => ({
  invitation: {
    status: invitation.status,
    sentAt: invitation.sentAt ?? null,
    sentTo: invitation.sentTo ?? null,
    expiresAt: invitation.expiresAt ?? null
  }
})

const stateError = (code, message) => apiError(HTTP_CONFLICT, code, message)

async function invalidatePending(db, userId, status) {
  await db
    .collection(invitationsCollection)
    .updateMany({ userId, status: 'pending' }, { $set: { status } })
}

async function updateUser(db, filter, set) {
  return db
    .collection(usersCollection)
    .findOneAndUpdate(
      filter,
      { $set: { ...set, updatedAt: new Date() }, $inc: { version: 1 } },
      { returnDocument: 'after', projection }
    )
}

/**
 * Issues a new single-use invitation (>= 256-bit token, stored hashed) and
 * sends it. Any previous pending invitation is invalidated first. A send
 * failure never throws: the invitation is recorded as failed and audited.
 */
async function sendNewInvitation(
  db,
  { notifier, expiryDays, actor, logger },
  user
) {
  const token = randomBytes(TOKEN_BYTES).toString('base64url')
  const now = new Date()
  const expiresAt = new Date(now.getTime() + expiryDays * MS_PER_DAY)
  const invitationId = randomUUID()

  await invalidatePending(db, user.id, 'superseded')
  await db.collection(invitationsCollection).insertOne({
    invitationId,
    userId: user.id,
    tokenHash: hashToken(token),
    createdAt: now,
    expiresAt,
    status: 'pending'
  })

  try {
    await notifier.send({
      recipientName: user.fullName,
      recipientEmail: user.email,
      token,
      expiresAt
    })
  } catch (error) {
    logFailure({
      ...logContext('issueInvitation', 'SEND-FAILED'),
      error,
      logger
    })
    await db
      .collection(invitationsCollection)
      .updateOne({ invitationId }, { $set: { status: 'failed' } })
    await recordAuditEvent(db, {
      action: 'USER_INVITATION_FAILED',
      recordType: 'user',
      recordId: user.id,
      performedBy: actor,
      subject: { userId: user.id }
    })

    return updateUser(
      db,
      { id: user.id },
      invitationState({ status: 'failed', sentAt: null, sentTo: null })
    )
  }

  await recordAuditEvent(db, {
    action: 'USER_INVITATION_SENT',
    recordType: 'user',
    recordId: user.id,
    performedBy: actor,
    subject: { userId: user.id }
  })

  return updateUser(
    db,
    { id: user.id },
    {
      status: 'invited',
      ...invitationState({
        status: 'sent',
        sentAt: now,
        sentTo: user.email,
        expiresAt
      })
    }
  )
}

export async function issueInvitation(db, context, user) {
  try {
    const updated = await sendNewInvitation(db, context, user)
    if (updated?.invitation?.status !== 'failed') {
      logInfo({
        journey: LOG_JOURNEY,
        entity: LOG_ENTITY,
        fn: 'issueInvitation',
        message: SUCCESS,
        logger: context?.logger
      })
    }
    return updated
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'issueInvitation',
      message: FAILURE,
      error,
      logger: context?.logger
    })
    throw error
  }
}

/** Re-issues an invitation for a created or invited user that has an email. */
export async function resendInvitation(db, userId, context) {
  const user = await getRequiredUser(db, userId)

  if (user.status === 'deactivated') {
    throw stateError('USER_DEACTIVATED', 'A deactivated user cannot be invited')
  }
  if (!['created', 'invited'].includes(user.status)) {
    throw stateError('INVALID_STATE', 'The user has already accepted')
  }
  if (!user.email) {
    throw apiError(
      HTTP_UNPROCESSABLE,
      'VALIDATION_FAILED',
      'The request is not valid',
      [
        {
          field: 'email',
          code: 'REQUIRED',
          message: 'Enter an email address'
        }
      ]
    )
  }

  return issueInvitation(db, context, user)
}

/** Revokes the pending invitation without changing the account status (idempotent). */
export async function revokeInvitation(db, userId, { actor }) {
  try {
    const user = await getRequiredUser(db, userId)

    if (user.invitation.status === 'revoked') {
      return user
    }
    if (user.invitation.status === 'accepted') {
      throw stateError(
        'INVITATION_ALREADY_ACCEPTED',
        'An accepted invitation cannot be revoked'
      )
    }
    if (user.invitation.status !== 'sent') {
      throw stateError(
        'NO_PENDING_INVITATION',
        'There is no pending invitation'
      )
    }

    await invalidatePending(db, userId, 'revoked')
    const updated = await updateUser(
      db,
      { id: userId, 'invitation.status': 'sent' },
      { 'invitation.status': 'revoked' }
    )

    if (updated) {
      await recordAuditEvent(db, {
        action: 'USER_INVITATION_REVOKED',
        recordType: 'user',
        recordId: userId,
        performedBy: actor,
        subject: { userId }
      })
    }

    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'revokeInvitation',
      message: SUCCESS
    })
    return updated ?? getRequiredUser(db, userId)
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'revokeInvitation',
      message: FAILURE,
      error
    })
    throw error
  }
}

const unusable = () =>
  apiError(
    HTTP_GONE,
    'INVITATION_NOT_USABLE',
    'The invitation has already been used, revoked or replaced'
  )

/**
 * Accepts an invitation for the verified user-kind subject: the token must be
 * pending and unexpired, the invitation is claimed atomically (single use) and
 * the subject is linked to exactly one user.
 */
async function claimInvitation(db, { token, subjectId }) {
  const invitations = db.collection(invitationsCollection)
  const invitation = await invitations.findOne(
    { tokenHash: hashToken(token) },
    { projection }
  )

  if (!invitation) {
    throw apiError(
      HTTP_NOT_FOUND,
      'INVITATION_NOT_FOUND',
      'The invitation was not found'
    )
  }
  if (invitation.status !== 'pending') {
    throw unusable()
  }
  if (invitation.expiresAt <= new Date()) {
    throw apiError(
      HTTP_GONE,
      'INVITATION_EXPIRED',
      'The invitation has expired'
    )
  }

  const claimed = await invitations.findOneAndUpdate(
    { invitationId: invitation.invitationId, status: 'pending' },
    { $set: { status: 'accepted', acceptedAt: new Date() } }
  )
  if (!claimed) {
    throw unusable()
  }

  let user
  try {
    user = await updateUser(
      db,
      { id: invitation.userId, status: 'invited', identity: null },
      {
        status: 'accepted',
        'invitation.status': 'accepted',
        identity: {
          provider: identityProvider,
          subjectId,
          linkedAt: new Date()
        }
      }
    )
  } catch (error) {
    await releaseInvitation(db, invitation.invitationId)
    if (error.code === MONGO_DUPLICATE_KEY) {
      throw stateError(
        'IDENTITY_ALREADY_LINKED',
        'This identity is already linked to a user'
      )
    }
    throw error
  }

  if (!user) {
    await releaseInvitation(db, invitation.invitationId)
    throw stateError('INVALID_STATE', 'The user cannot accept this invitation')
  }

  await recordAuditEvent(db, {
    action: 'USER_INVITATION_ACCEPTED',
    recordType: 'user',
    recordId: user.id,
    performedBy: { id: user.id, displayName: user.fullName, roles: [] },
    subject: { userId: user.id }
  })

  return user
}

export async function acceptInvitation(db, claim) {
  try {
    const user = await claimInvitation(db, claim)
    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'acceptInvitation',
      message: SUCCESS
    })
    return user
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'acceptInvitation',
      message: FAILURE,
      error
    })
    throw error
  }
}

const releaseInvitation = (db, invitationId) =>
  db
    .collection(invitationsCollection)
    .updateOne(
      { invitationId, status: 'accepted' },
      { $set: { status: 'pending' }, $unset: { acceptedAt: '' } }
    )
