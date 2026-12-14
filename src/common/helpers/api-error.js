import Boom from '@hapi/boom'
import { HTTP_UNPROCESSABLE } from '#/common/constants/http-status.js'

/**
 * Builds a Boom error whose payload follows the /v1 error envelope:
 * { error: { code, message, details? } }
 */
export function apiError(statusCode, code, message, details) {
  const error = new Boom.Boom(message, { statusCode })
  error.output.payload = {
    error: { code, message, ...(details ? { details } : {}) }
  }

  return error
}

const requiredTypes = new Set(['any.required', 'string.empty', 'array.min'])

/**
 * Hapi validation failAction for /v1 routes: 422 listing every field error.
 * Messages are generic so no submitted value is echoed back.
 */
export function v1FailAction(_request, _h, error) {
  const details = (error?.details ?? []).map((detail) => {
    const required = requiredTypes.has(detail.type)

    return {
      field: detail.path.join('.'),
      code: required ? 'REQUIRED' : 'INVALID_FORMAT',
      message: required ? 'A value is required' : 'The value is not valid'
    }
  })

  throw apiError(
    HTTP_UNPROCESSABLE,
    'VALIDATION_FAILED',
    'The request is not valid',
    details
  )
}
