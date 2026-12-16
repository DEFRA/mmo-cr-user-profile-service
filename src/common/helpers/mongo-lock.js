import { logWarn } from '#/common/helpers/logging/trace-log.js'

export async function acquireLock(locker, resource, logger) {
  const lock = await locker.lock(resource)
  if (!lock) {
    if (logger) {
      logWarn({
        journey: 'LOCKING',
        entity: 'MONGO-LOCK',
        fn: 'acquireLock',
        message: 'NOT-ACQUIRED',
        logger
      })
    }
    return null
  }
  return lock
}

export async function requireLock(locker, resource) {
  const lock = await locker.lock(resource)
  if (!lock) {
    throw new Error(`Failed to acquire lock for ${resource}`)
  }
  return lock
}
