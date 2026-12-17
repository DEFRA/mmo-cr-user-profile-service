import { logError, logWarn } from './trace-log.js'

/**
 * Expected client errors (4xx Boom) are logged as a warning with the status and API error code only, with no error
 * object or stack. Server errors (5xx) and anything that is not a Boom error keep `logError` with the error.
 * @param {{journey?: string, reference?: string, entity?: string, fn?: string, message?: string, error?: unknown, logger?: object}} entry
 */
export function logFailure(entry) {
  const { error } = entry
  if (error?.isBoom && error.output.statusCode < 500) {
    logWarn({
      ...entry,
      error: undefined,
      data: {
        statusCode: error.output.statusCode,
        code: error.output.payload?.error?.code
      }
    })
    return
  }
  logError(entry)
}
