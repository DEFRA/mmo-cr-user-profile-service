import Joi from 'joi'

import { auditCollection, loadUserContexts } from './auditWriter.js'
import { londonRange } from './londonDates.js'
import { logFailure } from '#/common/helpers/logging/log-failure.js'
import { logInfo } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'AUDIT'
const LOG_ENTITY = 'AUDIT-EVENT'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

export const MAX_BATCH_SIZE = 500
const MS_PER_MINUTE = 60_000
const FUTURE_TOLERANCE_MINUTES = 5
const MAX_FUTURE_MS = FUTURE_TOLERANCE_MINUTES * MS_PER_MINUTE
const MAX_DETAILS_BYTES = 4096
const MAX_TEXT = 500
const MAX_ID = 100
const DEFAULT_PAGE_SIZE = 10
const forbiddenDetailKeys =
  /e-?mail|phone|tel(ephone)?$|address|password|secret|token|authori[sz]ation/i

const text = (max = MAX_TEXT) => Joi.string().trim().min(1).max(max)

const noSensitiveDetails = (value, helpers) => {
  const unsafe = (node) =>
    node !== null &&
    typeof node === 'object' &&
    Object.entries(node).some(
      ([key, child]) => forbiddenDetailKeys.test(key) || unsafe(child)
    )

  if (unsafe(value) || JSON.stringify(value).length > MAX_DETAILS_BYTES) {
    return helpers.error('any.invalid')
  }

  return value
}

export const eventSchema = Joi.object({
  eventId: Joi.string().guid().required(),
  occurredAt: Joi.date().iso().required(),
  sourceService: Joi.string()
    .valid('user-profile', 'catch-recording', 'reference-data')
    .required(),
  recordType: Joi.string()
    .valid('user', 'vessel', 'trip', 'service')
    .required(),
  recordReference: Joi.object({
    id: text(MAX_ID).required(),
    display: text().required()
  }).required(),
  action: Joi.object({
    code: Joi.string()
      .pattern(/^[A-Z][A-Z0-9_]*$/)
      .max(MAX_ID)
      .required(),
    text: text().required()
  }).required(),
  actor: Joi.object({
    kind: Joi.string().valid('user', 'staff', 'system').required(),
    id: text(MAX_ID).required(),
    displayName: text().required(),
    role: text().allow(null)
  }).required(),
  subjectUser: Joi.object({
    id: text(MAX_ID).required(),
    displayName: text(),
    userNumber: Joi.number().integer(),
    vesselRole: text(MAX_ID).allow(null)
  }),
  vessel: Joi.object({
    id: text(MAX_ID).required(),
    pln: text(MAX_ID).allow(null),
    name: text().allow(null)
  }),
  details: Joi.object().custom(noSensitiveDetails, 'sensitive data check')
})

const escapeRegex = (value) =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

const rejection = (index, eventId, code) => ({
  index,
  ...(eventId ? { eventId } : {}),
  status: 'rejected',
  error: { code }
})

export async function createAuditIndexes(db) {
  const events = db.collection(auditCollection)

  await events.createIndex({ eventId: 1 }, { unique: true })
  await events.createIndex({ occurredAt: -1, _id: 1 })
  await events.createIndex({ recordType: 1, occurredAt: -1 })
  await events.createIndex({ 'recordReference.id': 1, occurredAt: -1 })
  await events.createIndex({ 'subjectUser.id': 1, occurredAt: -1 })
  await events.createIndex({ 'vessel.id': 1, occurredAt: -1 })
}

/**
 * Idempotently appends events. Valid events are written with an upsert keyed on
 * eventId (`$setOnInsert`), so a repeated id is accepted and never overwritten.
 * Returns one result per input event, in order.
 */
async function upsertAuditEvents(db, events, { now = new Date() } = {}) {
  const results = Array.from({ length: events.length })
  const valid = []

  for (const [index, raw] of events.entries()) {
    const { value, error } = eventSchema.validate(raw, { abortEarly: false })
    const eventId = typeof raw?.eventId === 'string' ? raw.eventId : undefined

    if (error) {
      results[index] = rejection(index, eventId, 'INVALID_EVENT')
    } else if (value.occurredAt.getTime() > now.getTime() + MAX_FUTURE_MS) {
      results[index] = rejection(index, eventId, 'OCCURRED_AT_IN_FUTURE')
    } else {
      valid.push({ index, event: value })
    }
  }

  if (valid.length > 0) {
    const contexts = await loadUserContexts(
      db,
      valid.map(({ event }) => event.subjectUser?.id)
    )
    const operations = valid.map(({ event }) => {
      const known = contexts.get(event.subjectUser?.id)
      const document = {
        ...event,
        subjectUser: event.subjectUser
          ? {
              ...event.subjectUser,
              displayName: event.subjectUser.displayName ?? known?.fullName,
              userNumber: event.subjectUser.userNumber ?? known?.userNumber
            }
          : null,
        vessel: event.vessel ?? null,
        details: event.details ?? null,
        ingestedAt: now
      }

      return {
        updateOne: {
          filter: { eventId: event.eventId },
          update: { $setOnInsert: document },
          upsert: true
        }
      }
    })
    const { upsertedIds } = await db
      .collection(auditCollection)
      .bulkWrite(operations, { ordered: false })

    for (const [position, { index, event }] of valid.entries()) {
      results[index] = {
        index,
        eventId: event.eventId,
        status: position in upsertedIds ? 'accepted' : 'duplicate'
      }
    }
  }

  return results
}

export async function ingestAuditEvents(db, events, options) {
  try {
    const results = await upsertAuditEvents(db, events, options)
    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'ingestAuditEvents',
      message: SUCCESS,
      data: {
        received: events.length,
        accepted: results.filter(({ status }) => status === 'accepted').length
      }
    })
    return results
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'ingestAuditEvents',
      message: FAILURE,
      error
    })
    throw error
  }
}

const projectItem = (event) => ({
  eventId: event.eventId,
  occurredAt: event.occurredAt.toISOString(),
  sourceService: event.sourceService,
  recordType: event.recordType,
  recordReference: event.recordReference,
  action: event.action,
  subjectUser: event.subjectUser ?? null,
  vessel: event.vessel ? { id: event.vessel.id, pln: event.vessel.pln } : null,
  actor: { kind: event.actor.kind, displayName: event.actor.displayName },
  links: {
    recordId: event.recordReference.id,
    recordType: event.recordType
  }
})

const projectHistoryItem = (event) => ({
  occurredAt: event.occurredAt.toISOString(),
  action: event.action,
  performedBy: {
    kind: event.actor.kind,
    displayName:
      event.actor.kind === 'system' ? 'System' : event.actor.displayName,
    role: event.actor.role ?? null
  }
})

async function page(db, filter, { page: number = 1, pageSize }, project) {
  const events = db.collection(auditCollection)
  const [items, totalItems] = await Promise.all([
    events
      .find(filter, { projection: { _id: 0, details: 0 } })
      .sort({ occurredAt: -1, _id: 1 })
      .skip((number - 1) * pageSize)
      .limit(pageSize)
      .toArray(),
    events.countDocuments(filter)
  ])

  return {
    items: items.map(project),
    page: number,
    pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / pageSize)
  }
}

const searchFields = [
  'recordType',
  'recordReference.display',
  'subjectUser.userNumber',
  'subjectUser.displayName',
  'vessel.pln',
  'action.text',
  'actor.displayName'
]

const occurredAtClause = (range) =>
  range.start || range.end
    ? [
        {
          occurredAt: {
            ...(range.start ? { $gte: range.start } : {}),
            ...(range.end ? { $lt: range.end } : {})
          }
        }
      ]
    : []

const actorClause = (performedBy) =>
  performedBy
    ? [
        {
          'actor.displayName': {
            $regex: escapeRegex(performedBy),
            $options: 'i'
          }
        }
      ]
    : []

const searchClause = (s) => {
  if (!s) {
    return []
  }

  const pattern = { $regex: escapeRegex(s), $options: 'i' }

  return [
    {
      $or: [
        ...searchFields
          .filter((field) => field !== 'subjectUser.userNumber')
          .map((field) => ({ [field]: pattern })),
        ...(/^\d+$/.test(s) ? [{ 'subjectUser.userNumber': Number(s) }] : [])
      ]
    }
  ]
}

/** Returns null when `from` or `to` is not a valid date. */
export function buildAuditFilter({ s, from, to, performedBy, recordType }) {
  const range = londonRange(from, to)
  if (!range) {
    return null
  }

  const and = [
    ...occurredAtClause(range),
    ...(recordType?.length > 0 ? [{ recordType: { $in: recordType } }] : []),
    ...actorClause(performedBy),
    ...searchClause(s)
  ]

  return and.length > 0 ? { $and: and } : {}
}

export const queryAuditEvents = (db, filter, paging) =>
  page(db, filter, { pageSize: DEFAULT_PAGE_SIZE, ...paging }, projectItem)

export const userHistory = (db, userId, paging) =>
  page(
    db,
    {
      $or: [
        { recordType: 'user', 'recordReference.id': userId },
        { 'subjectUser.id': userId }
      ]
    },
    paging,
    projectHistoryItem
  )

export const vesselHistory = (db, vesselId, paging) =>
  page(db, { 'vessel.id': vesselId }, paging, projectHistoryItem)
