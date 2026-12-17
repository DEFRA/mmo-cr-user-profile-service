import { createHash, randomUUID } from 'node:crypto'

import {
  HTTP_CONFLICT,
  HTTP_UNPROCESSABLE,
  MONGO_DUPLICATE_KEY
} from '#/common/constants/http-status.js'
import { apiError } from '#/common/helpers/api-error.js'
import { recordAuditEvent } from '#/services/audit/auditWriter.js'
import { getRequiredUser } from '#/services/users/userService.js'
import { resolveVessel } from '#/services/vesselLinks/vesselLinkService.js'
import { logFailure } from '#/common/helpers/logging/log-failure.js'
import { logInfo } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'NOTES'
const LOG_ENTITY = 'NOTE'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

export const notesCollection = 'notes'
export const subjectTypes = ['user', 'vessel']
export const MAX_NOTE_LENGTH = 2000
export const DEFAULT_PAGE_SIZE = 50
const projection = { _id: 0, requestHash: 0, idempotencyKey: 0 }

export async function createNoteIndexes(db) {
  const notes = db.collection(notesCollection)

  await notes.createIndex({ id: 1 }, { unique: true })
  await notes.createIndex({ subjectType: 1, subjectId: 1, createdAt: -1 })
  await notes.createIndex(
    { 'author.id': 1, idempotencyKey: 1 },
    {
      unique: true,
      partialFilterExpression: { idempotencyKey: { $type: 'string' } }
    }
  )
}

export const toNoteRepresentation = (note) => ({
  id: note.id,
  subjectType: note.subjectType,
  subjectId: note.subjectId,
  text: note.text,
  createdAt: note.createdAt.toISOString(),
  author: note.author
})

/** Validates and trims the note text; returns the cleaned text. */
export function validateNoteText(value) {
  const fail = (code, message) =>
    apiError(
      HTTP_UNPROCESSABLE,
      'VALIDATION_FAILED',
      'The request is not valid',
      [{ field: 'text', code, message }]
    )
  const text = typeof value === 'string' ? value.trim() : ''

  if (text === '') {
    throw fail('REQUIRED', 'Enter a note')
  }
  if (text.length > MAX_NOTE_LENGTH) {
    throw fail('TOO_LONG', 'Note must be 2,000 characters or fewer')
  }

  return text
}

const hashRequest = (...parts) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')

async function validateSubject(db, { subjectType, subjectId }, client) {
  if (subjectType === 'user') {
    await getRequiredUser(db, subjectId)
    return null
  }

  return { id: subjectId, ...(await resolveVessel(client, subjectId)) }
}

function replay(existing, requestHash) {
  if (existing.requestHash !== requestHash) {
    throw apiError(
      HTTP_CONFLICT,
      'IDEMPOTENCY_KEY_REUSED',
      'The Idempotency-Key was already used with a different request'
    )
  }

  return { note: existing, created: false }
}

/**
 * Adds an immutable note. With an Idempotency-Key, repeating the same request
 * by the same author returns the original note without a second note or audit
 * event; reusing the key for a different request is a 409.
 */
async function persistNote(
  db,
  { subjectType, subjectId, text: rawText },
  { actor, idempotencyKey = null, referenceDataClient }
) {
  const text = validateNoteText(rawText)
  const requestHash = hashRequest(subjectType, subjectId, text)
  const notes = db.collection(notesCollection)

  if (idempotencyKey) {
    const existing = await notes.findOne({
      'author.id': actor.id,
      idempotencyKey
    })
    if (existing) {
      return replay(existing, requestHash)
    }
  }

  const vessel = await validateSubject(
    db,
    { subjectType, subjectId },
    referenceDataClient
  )
  const note = {
    id: randomUUID(),
    subjectType,
    subjectId,
    text,
    createdAt: new Date(),
    author: {
      id: actor.id,
      displayName: actor.displayName,
      role: actor.roles.join(', ') || null
    },
    ...(idempotencyKey ? { idempotencyKey, requestHash } : {})
  }

  try {
    await notes.insertOne({ ...note })
  } catch (error) {
    if (error?.code === MONGO_DUPLICATE_KEY && idempotencyKey) {
      return replay(
        await notes.findOne({ 'author.id': actor.id, idempotencyKey }),
        requestHash
      )
    }
    throw error
  }

  await recordAuditEvent(db, {
    action: 'NOTE_ADDED',
    recordType: subjectType,
    recordId: subjectId,
    performedBy: actor,
    subject: subjectType === 'user' ? { userId: subjectId } : null,
    vessel,
    details: { noteId: note.id }
  })

  return { note, created: true }
}

export async function createNote(db, input, options) {
  try {
    const outcome = await persistNote(db, input, options)
    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'createNote',
      message: SUCCESS,
      data: { created: outcome.created }
    })
    return outcome
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'createNote',
      message: FAILURE,
      error
    })
    throw error
  }
}

export async function listNotes(
  db,
  { subjectType, subjectId, page = 1, pageSize = DEFAULT_PAGE_SIZE }
) {
  const filter = { subjectType, subjectId }
  const notes = db.collection(notesCollection)
  const [items, totalItems] = await Promise.all([
    notes
      .find(filter, { projection })
      .sort({ createdAt: -1, id: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .toArray(),
    notes.countDocuments(filter)
  ])

  return {
    items: items.map(toNoteRepresentation),
    page,
    pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / pageSize)
  }
}
