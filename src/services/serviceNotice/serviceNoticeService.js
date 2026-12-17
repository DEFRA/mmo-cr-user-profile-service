import { createHash } from 'node:crypto'

import { HTTP_UNPROCESSABLE } from '#/common/constants/http-status.js'
import { apiError } from '#/common/helpers/api-error.js'
import { recordAuditEvent } from '#/services/audit/auditWriter.js'
import { logFailure } from '#/common/helpers/logging/log-failure.js'
import { logInfo } from '#/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'SERVICE-NOTICE'
const LOG_ENTITY = 'NOTICE'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

export const serviceNoticeCollection = 'serviceNotice'
export const MAX_NOTICE_LENGTH = 500
const NOTICE_ID = 'current'
const RECORD_ID = 'service-notice'

/** Validates and trims the message; returns the cleaned text. */
export function validateNoticeMessage(value) {
  const fail = (code, text) =>
    apiError(
      HTTP_UNPROCESSABLE,
      'VALIDATION_FAILED',
      'The request is not valid',
      [{ field: 'message', code, message: text }]
    )
  const message = typeof value === 'string' ? value.trim() : ''

  if (message === '') {
    throw fail('REQUIRED', 'Enter a service message')
  }
  if (message.length > MAX_NOTICE_LENGTH) {
    throw fail('TOO_LONG', 'Service message must be 500 characters or fewer')
  }

  return message
}

export const noticeEtag = (notice) =>
  `"${createHash('sha256')
    .update(
      `${notice?.message ?? ''}|${notice?.updatedAt?.toISOString() ?? ''}`
    )
    .digest('hex')
    .slice(0, 16)}"`

export const getNotice = (db) =>
  db.collection(serviceNoticeCollection).findOne({ _id: NOTICE_ID })

export const toPublicNotice = (notice) => ({
  message: notice?.message ?? null,
  updatedAt: notice?.message ? notice.updatedAt.toISOString() : null
})

export const toAdminNotice = (notice) => ({
  ...toPublicNotice(notice),
  updatedBy: notice?.message
    ? {
        displayName: notice.updatedBy.displayName,
        role: notice.updatedBy.roles?.[0] ?? null
      }
    : null
})

async function saveNotice(db, message, actor, action) {
  try {
    const updatedAt = new Date()
    const notice = {
      message,
      updatedAt,
      updatedBy: { displayName: actor.displayName, roles: actor.roles }
    }

    await db
      .collection(serviceNoticeCollection)
      .updateOne({ _id: NOTICE_ID }, { $set: notice }, { upsert: true })
    await recordAuditEvent(db, {
      action,
      recordType: 'service',
      recordId: RECORD_ID,
      performedBy: actor,
      subject: null,
      details: message ? { message } : {}
    })

    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'saveNotice',
      message: SUCCESS
    })
    return notice
  } catch (error) {
    logFailure({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'saveNotice',
      message: FAILURE,
      error
    })
    throw error
  }
}

export const setNotice = (db, message, actor) =>
  saveNotice(db, message, actor, 'SERVICE_NOTICE_UPDATED')

export const clearNotice = (db, actor) =>
  saveNotice(db, null, actor, 'SERVICE_NOTICE_CLEARED')
