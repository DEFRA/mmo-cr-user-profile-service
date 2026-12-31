// Accepts only the exact strings "true"/"false" (or real booleans). Unlike convict's
// built-in Boolean, any other value (e.g. "yes", "1") is rejected so startup fails closed.
export const convictStrictBoolean = {
  name: 'strict-boolean',
  validate: function validateStrictBoolean(value) {
    if (typeof value !== 'boolean') {
      throw new TypeError('must be exactly "true" or "false"')
    }
  },
  coerce: function coerceStrictBoolean(value) {
    if (typeof value !== 'string') {
      return value
    }

    const normalised = value.trim().toLowerCase()

    if (normalised === 'true') {
      return true
    }

    return normalised === 'false' ? false : value
  }
}
