import { randomUUID } from 'node:crypto'

import { apiError } from '#/common/helpers/api-error.js'
import {
  HTTP_CONFLICT,
  HTTP_NOT_FOUND,
  HTTP_PRECONDITION_FAILED,
  HTTP_UNPROCESSABLE,
  MONGO_DUPLICATE_KEY
} from '#/common/constants/http-status.js'
import { recordAuditEvent } from '#/services/audit/auditWriter.js'
import {
  validateAmendUser,
  validateCreateUser
} from '#/services/users/userValidation.js'

export const usersCollection = 'users'
const countersCollection = 'counters'
const projection = { _id: 0 }
const MAX_IDS = 100
const DEFAULT_PAGE_SIZE = 10

const sortFields = {
  fullName: 'nameSearch',
  createdAt: 'createdAt',
  status: 'status'
}

const escapeRegex = (text) =>
  text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
const stripSpaces = (text) => text.replaceAll(/\s+/g, '')

export async function createUserIndexes(db) {
  const users = db.collection(usersCollection)

  await users.createIndex({ id: 1 }, { unique: true })
  await users.createIndex({ userNumber: 1 }, { unique: true })
  await users.createIndex(
    { emailLower: 1 },
    {
      unique: true,
      partialFilterExpression: { emailLower: { $type: 'string' } }
    }
  )
  await users.createIndex(
    { 'identity.subjectId': 1 },
    {
      unique: true,
      partialFilterExpression: { 'identity.subjectId': { $type: 'string' } }
    }
  )
  await users.createIndex({ nameSearch: 1, id: 1 })
  await users.createIndex({ createdAt: -1, id: 1 })
}

async function nextUserNumber(db) {
  const counter = await db
    .collection(countersCollection)
    .findOneAndUpdate(
      { _id: 'userNumber' },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    )

  return counter.seq
}

const emailInUse = () =>
  apiError(
    HTTP_CONFLICT,
    'ALREADY_IN_USE',
    'This email address is already registered',
    [
      {
        field: 'email',
        code: 'ALREADY_IN_USE',
        message: 'This email address is already registered'
      }
    ]
  )

// A sent invitation whose expiry has passed reads as expired without a background job
const effectiveInvitationStatus = ({ status, expiresAt }) =>
  status === 'sent' && expiresAt && expiresAt <= new Date() ? 'expired' : status

/**
 * Applies contact-detail protection (PRD U-5): callers without the capability
 * receive null email, telephone and invitation recipient and a restriction flag.
 */
export function toUserRepresentation(user, { canSeeContact }) {
  const representation = {
    id: user.id,
    userNumber: user.userNumber,
    fullName: user.fullName,
    email: canSeeContact ? user.email : null,
    telephone: canSeeContact ? user.telephone : null,
    address: user.address,
    administration: user.administration,
    assistedDigital: user.assistedDigital,
    status: user.status,
    previousStatus: user.previousStatus,
    channel: user.channel,
    createdAt: user.createdAt,
    createdBy: user.createdBy,
    invitation: {
      status: effectiveInvitationStatus(user.invitation),
      sentAt: user.invitation.sentAt,
      sentTo: canSeeContact ? user.invitation.sentTo : null,
      expiresAt: user.invitation.expiresAt
    },
    identity: user.identity
      ? { provider: user.identity.provider, linkedAt: user.identity.linkedAt }
      : null,
    version: user.version,
    updatedAt: user.updatedAt
  }

  return canSeeContact
    ? representation
    : { ...representation, contactDetailsRestricted: true }
}

function toListItem(user, { canSeeContact, view }) {
  if (view === 'lookup') {
    return {
      id: user.id,
      userNumber: user.userNumber,
      fullName: user.fullName,
      status: user.status
    }
  }

  const item = {
    id: user.id,
    userNumber: user.userNumber,
    fullName: user.fullName,
    email: canSeeContact ? user.email : null,
    telephone: canSeeContact ? user.telephone : null,
    administration: user.administration,
    status: user.status,
    assistedDigital: user.assistedDigital,
    channel: user.channel,
    createdAt: user.createdAt
  }

  return canSeeContact ? item : { ...item, contactDetailsRestricted: true }
}

export async function createUser(db, payload, actor) {
  const input = validateCreateUser(payload)
  const now = new Date()
  const user = {
    id: randomUUID(),
    userNumber: await nextUserNumber(db),
    fullName: input.fullName,
    nameSearch: input.fullName.toLowerCase(),
    email: input.email,
    emailLower: input.email ? input.email.toLowerCase() : null,
    telephone: input.telephone,
    telephoneSearch: input.telephone ? stripSpaces(input.telephone) : null,
    address: input.address,
    administration: input.administration,
    assistedDigital: input.assistedDigital,
    status: 'created',
    previousStatus: null,
    channel: input.channel,
    createdAt: now,
    createdBy: actor,
    invitation: { status: 'none', sentAt: null, sentTo: null, expiresAt: null },
    identity: null,
    version: 1,
    updatedAt: now
  }

  try {
    await db.collection(usersCollection).insertOne({ ...user })
  } catch (error) {
    if (error.code === MONGO_DUPLICATE_KEY) {
      throw emailInUse()
    }
    throw error
  }

  await recordAuditEvent(db, {
    action: 'USER_CREATED',
    recordType: 'user',
    recordId: user.id,
    performedBy: actor,
    subject: { userId: user.id }
  })

  return user
}

export async function findUserById(db, userId) {
  return db.collection(usersCollection).findOne({ id: userId }, { projection })
}

export async function findUserBySubject(db, subjectId) {
  return db
    .collection(usersCollection)
    .findOne({ 'identity.subjectId': subjectId }, { projection })
}

export async function getRequiredUser(db, userId) {
  const user = await findUserById(db, userId)

  if (!user) {
    throw apiError(HTTP_NOT_FOUND, 'USER_NOT_FOUND', 'User not found')
  }

  return user
}

function buildSearchFilter(search, canSeeContact) {
  const text = search.trim().toLowerCase()
  const clauses = [{ nameSearch: { $regex: escapeRegex(text) } }]

  if (canSeeContact) {
    clauses.push({ emailLower: { $regex: escapeRegex(text) } })
    const compact = stripSpaces(text)
    if (compact) {
      clauses.push({ telephoneSearch: { $regex: escapeRegex(compact) } })
    }
  }

  return { $or: clauses }
}

// Deactivated users are hidden unless searched for or explicitly requested
function buildStatusFilter(statuses, search) {
  if (statuses.length > 0) {
    return { $in: statuses }
  }

  return search ? null : { $ne: 'deactivated' }
}

async function buildListFilter(db, query, canSeeContact) {
  const search = query.s?.trim() ?? ''
  const statuses = query.status ?? []
  const and = []

  const statusFilter = buildStatusFilter(statuses, search)
  if (statusFilter) {
    and.push({ status: statusFilter })
  }
  if (query.assistedDigital?.length > 0) {
    and.push({ assistedDigital: { $in: query.assistedDigital } })
  }
  if (query.administration?.length > 0) {
    and.push({ administration: { $in: query.administration } })
  }
  if (search) {
    and.push(buildSearchFilter(search, canSeeContact))
  }
  if (query.notLinkedToVesselId) {
    const linkedUserIds = await db
      .collection('vessel-links')
      .distinct('userId', { vesselId: query.notLinkedToVesselId })
    and.push({ id: { $nin: linkedUserIds } })
  }

  return and.length > 0 ? { $and: and } : {}
}

function buildSort(sort) {
  const descending = sort.startsWith('-')
  const field = sortFields[descending ? sort.slice(1) : sort]

  return { [field]: descending ? -1 : 1, id: 1 }
}

export async function listUsers(db, query, { canSeeContact }) {
  const collection = db.collection(usersCollection)
  const view = query.view ?? 'full'
  let filter
  let page = query.page ?? 1
  let pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE

  if (query.ids) {
    const ids = [...new Set(query.ids)]
    if (ids.length > MAX_IDS) {
      throw apiError(
        HTTP_UNPROCESSABLE,
        'VALIDATION_FAILED',
        'The request is not valid',
        [{ field: 'ids', code: 'INVALID_FORMAT', message: 'Too many ids' }]
      )
    }
    filter = { id: { $in: ids } }
    page = 1
    pageSize = MAX_IDS
  } else {
    filter = await buildListFilter(db, query, canSeeContact)
  }

  const [users, totalItems] = await Promise.all([
    collection
      .find(filter, { projection })
      .sort(buildSort(query.sort ?? '-createdAt'))
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .toArray(),
    collection.countDocuments(filter)
  ])

  return {
    items: users.map((user) => toListItem(user, { canSeeContact, view })),
    page,
    pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / pageSize)
  }
}

export async function amendUser(
  db,
  userId,
  payload,
  { expectedVersion, actor }
) {
  const user = await getRequiredUser(db, userId)

  if (user.status === 'deactivated') {
    throw apiError(
      HTTP_CONFLICT,
      'USER_DEACTIVATED',
      'A deactivated user cannot be amended'
    )
  }
  if (user.version !== expectedVersion) {
    throw staleVersion()
  }

  const input = validateAmendUser(payload, {
    assistedDigital: user.assistedDigital
  })
  const changes = { ...input }

  if ('fullName' in input) {
    changes.nameSearch = input.fullName.toLowerCase()
  }
  if ('email' in input) {
    changes.emailLower = input.email ? input.email.toLowerCase() : null
  }
  if ('telephone' in input) {
    changes.telephoneSearch = input.telephone
      ? stripSpaces(input.telephone)
      : null
  }

  let result
  try {
    result = await db
      .collection(usersCollection)
      .findOneAndUpdate(
        { id: userId, version: expectedVersion },
        { $set: { ...changes, updatedAt: new Date() }, $inc: { version: 1 } },
        { returnDocument: 'after', projection }
      )
  } catch (error) {
    if (error.code === MONGO_DUPLICATE_KEY) {
      throw emailInUse()
    }
    throw error
  }

  // A concurrent writer changed the version between the read and the update
  if (!result) {
    throw staleVersion()
  }

  await recordAuditEvent(db, {
    action: 'USER_DETAILS_AMENDED',
    recordType: 'user',
    recordId: userId,
    performedBy: actor,
    subject: { userId },
    details: { fields: Object.keys(input) }
  })

  return result
}

export function staleVersion() {
  return apiError(
    HTTP_PRECONDITION_FAILED,
    'PRECONDITION_FAILED',
    'The user has changed since it was last read'
  )
}

async function transitionUser(db, userId, { from, set, action, actor }) {
  const updated = await db.collection(usersCollection).findOneAndUpdate(
    { id: userId, ...from },
    {
      $set: { ...set, updatedAt: new Date() },
      $inc: { version: 1 }
    },
    { returnDocument: 'after', projection }
  )

  if (updated) {
    await recordAuditEvent(db, {
      action,
      recordType: 'user',
      recordId: userId,
      performedBy: actor,
      subject: { userId }
    })
  }

  return updated
}

/** Deactivates a user (idempotent), retaining all data and revoking pending invitations. */
export async function deactivateUser(db, userId, { actor }) {
  const user = await getRequiredUser(db, userId)

  if (user.status === 'deactivated') {
    return user
  }

  await db
    .collection('invitations')
    .updateMany({ userId, status: 'pending' }, { $set: { status: 'revoked' } })

  const set = { status: 'deactivated', previousStatus: user.status }
  if (user.invitation.status === 'sent') {
    set['invitation.status'] = 'revoked'
  }

  const updated = await transitionUser(db, userId, {
    from: { status: user.status },
    set,
    action: 'USER_DEACTIVATED',
    actor
  })

  // A concurrent change won; report the current state
  return updated ?? getRequiredUser(db, userId)
}

/** Restores the status held before deactivation (default accepted). */
export async function reactivateUser(db, userId, { actor }) {
  const user = await getRequiredUser(db, userId)

  if (user.status !== 'deactivated') {
    throw apiError(
      HTTP_CONFLICT,
      'USER_NOT_DEACTIVATED',
      'The user is not deactivated'
    )
  }

  const updated = await transitionUser(db, userId, {
    from: { status: 'deactivated' },
    set: { status: user.previousStatus ?? 'accepted', previousStatus: null },
    action: 'USER_REACTIVATED',
    actor
  })

  if (!updated) {
    throw apiError(
      HTTP_CONFLICT,
      'USER_NOT_DEACTIVATED',
      'The user is not deactivated'
    )
  }

  return updated
}
