import Joi from 'joi'

import { apiError } from '#/common/helpers/api-error.js'
import { HTTP_UNPROCESSABLE } from '#/common/constants/http-status.js'

export const administrations = [
  'England',
  'Wales',
  'Scotland',
  'Northern Ireland',
  'Isle of Man'
]
export const channels = ['web', 'app', 'helpline']

const MAX_NAME = 200
const MAX_EMAIL = 254
const MAX_PHONE = 20
const MAX_ADDRESS_LINE = 100
const MAX_USER_VESSELS = 100
const MAX_VESSEL_FIELD = 100
const POSTCODE_INWARD_LENGTH = 3

const telephonePattern = /^[0-9\s+()-]+$/
const postcodePattern = /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/
const emailSchema = Joi.string().email()
const vesselField = Joi.string().trim().max(MAX_VESSEL_FIELD).required()
const userVesselsSchema = Joi.array()
  .items(
    Joi.object({
      id: vesselField,
      legacyId: vesselField,
      role: vesselField
    })
  )
  .max(MAX_USER_VESSELS)

const messages = {
  fullName: 'Enter a full name or company name',
  assistedDigital: 'Select whether the user needs assisted digital support',
  email: 'Enter an email address',
  telephone: 'Enter a telephone number in the correct format',
  'address.line1': 'Enter the first line of the address',
  'address.townOrCity': 'Enter a town or city',
  'address.postcode': 'Enter a postcode',
  administration: 'Select an administration',
  channel: 'Select a channel',
  userVessels: 'Enter vessels with an id, legacy id and role'
}

const fail = (errors, field, code) =>
  errors.push({
    field,
    code,
    message: messages[field] ?? 'The value is not valid'
  })

const isBlank = (value) =>
  value === undefined || value === null || String(value).trim() === ''

export function normalisePostcode(value) {
  const compact = value.replaceAll(/\s+/g, '').toUpperCase()

  return postcodePattern.test(compact)
    ? `${compact.slice(0, -POSTCODE_INWARD_LENGTH)} ${compact.slice(-POSTCODE_INWARD_LENGTH)}`
    : null
}

function checkRequiredText(errors, field, value, max) {
  if (typeof value !== 'string' || isBlank(value)) {
    fail(errors, field, 'REQUIRED')
    return null
  }
  if (value.trim().length > max) {
    fail(errors, field, 'INVALID_FORMAT')
    return null
  }
  return value.trim()
}

function checkOptionalText(errors, field, value, max) {
  if (isBlank(value)) {
    return null
  }
  if (typeof value !== 'string' || value.trim().length > max) {
    fail(errors, field, 'INVALID_FORMAT')
    return null
  }
  return value.trim()
}

function checkEmail(errors, value, required) {
  if (isBlank(value)) {
    if (required) {
      fail(errors, 'email', 'REQUIRED')
    }
    return null
  }
  const email = typeof value === 'string' ? value.trim() : ''

  if (
    !email ||
    email.length > MAX_EMAIL ||
    emailSchema.validate(email).error !== undefined
  ) {
    fail(errors, 'email', 'INVALID_FORMAT')
    return null
  }
  return email
}

function checkTelephone(errors, value) {
  if (isBlank(value)) {
    return null
  }
  if (
    typeof value !== 'string' ||
    value.trim().length > MAX_PHONE ||
    !telephonePattern.test(value.trim())
  ) {
    fail(errors, 'telephone', 'INVALID_FORMAT')
    return null
  }
  return value.trim()
}

function checkAddress(errors, value) {
  const address = value && typeof value === 'object' ? value : {}
  const postcodeRaw = address.postcode
  let postcode = null

  if (isBlank(postcodeRaw)) {
    fail(errors, 'address.postcode', 'REQUIRED')
  } else {
    postcode =
      typeof postcodeRaw === 'string' ? normalisePostcode(postcodeRaw) : null
    if (!postcode) {
      fail(errors, 'address.postcode', 'INVALID_FORMAT')
    }
  }

  return {
    line1: checkRequiredText(
      errors,
      'address.line1',
      address.line1,
      MAX_ADDRESS_LINE
    ),
    line2: checkOptionalText(
      errors,
      'address.line2',
      address.line2,
      MAX_ADDRESS_LINE
    ),
    townOrCity: checkRequiredText(
      errors,
      'address.townOrCity',
      address.townOrCity,
      MAX_ADDRESS_LINE
    ),
    county: checkOptionalText(
      errors,
      'address.county',
      address.county,
      MAX_ADDRESS_LINE
    ),
    postcode
  }
}

function checkEnum(errors, field, value, allowed) {
  if (isBlank(value)) {
    fail(errors, field, 'REQUIRED')
    return null
  }
  if (!allowed.includes(value)) {
    fail(errors, field, 'INVALID_FORMAT')
    return null
  }
  return value
}

function checkUserVessels(errors, value) {
  const { error, value: userVessels } = userVesselsSchema.validate(value)

  if (error) {
    fail(errors, 'userVessels', 'INVALID_FORMAT')
    return null
  }
  return userVessels
}

function throwIfInvalid(errors) {
  if (errors.length > 0) {
    throw apiError(
      HTTP_UNPROCESSABLE,
      'VALIDATION_FAILED',
      'The request is not valid',
      errors
    )
  }
}

function rejectUnknownFields(errors, payload, allowed) {
  Object.keys(payload)
    .filter((key) => !allowed.includes(key))
    .forEach((key) =>
      errors.push({
        field: key,
        code: 'INVALID_FORMAT',
        message: 'This field cannot be set'
      })
    )
}

const createFields = [
  'fullName',
  'assistedDigital',
  'email',
  'telephone',
  'address',
  'administration',
  'channel',
  'userVessels'
]
const amendFields = [
  'fullName',
  'email',
  'telephone',
  'address',
  'administration',
  'userVessels'
]

/** Validates a create payload, reporting every field error (422). */
export function validateCreateUser(payload) {
  const errors = []
  rejectUnknownFields(errors, payload, createFields)

  let assistedDigital = null
  if (typeof payload.assistedDigital === 'boolean') {
    assistedDigital = payload.assistedDigital
  } else {
    fail(
      errors,
      'assistedDigital',
      payload.assistedDigital === undefined ? 'REQUIRED' : 'INVALID_FORMAT'
    )
  }

  const value = {
    fullName: checkRequiredText(errors, 'fullName', payload.fullName, MAX_NAME),
    assistedDigital,
    email: checkEmail(errors, payload.email, assistedDigital !== true),
    telephone: checkTelephone(errors, payload.telephone),
    address: checkAddress(errors, payload.address),
    administration: checkEnum(
      errors,
      'administration',
      payload.administration,
      administrations
    ),
    channel: checkEnum(errors, 'channel', payload.channel, channels)
  }
  if (payload.userVessels !== undefined) {
    value.userVessels = checkUserVessels(errors, payload.userVessels)
  }

  throwIfInvalid(errors)
  return value
}

/**
 * Validates an amend payload. Only supplied fields are checked; email is
 * required unless the stored user is assisted digital.
 */
export function validateAmendUser(payload, { assistedDigital }) {
  const errors = []
  rejectUnknownFields(errors, payload, amendFields)

  if (Object.keys(payload).length === 0) {
    errors.push({
      field: 'body',
      code: 'REQUIRED',
      message: 'Provide at least one field to amend'
    })
  }

  const value = {}
  if ('fullName' in payload) {
    value.fullName = checkRequiredText(
      errors,
      'fullName',
      payload.fullName,
      MAX_NAME
    )
  }
  if ('email' in payload) {
    value.email = checkEmail(errors, payload.email, assistedDigital !== true)
  }
  if ('telephone' in payload) {
    value.telephone = checkTelephone(errors, payload.telephone)
  }
  if ('address' in payload) {
    value.address = checkAddress(errors, payload.address)
  }
  if ('administration' in payload) {
    value.administration = checkEnum(
      errors,
      'administration',
      payload.administration,
      administrations
    )
  }
  if ('userVessels' in payload) {
    value.userVessels = checkUserVessels(errors, payload.userVessels)
  }

  throwIfInvalid(errors)
  return value
}
