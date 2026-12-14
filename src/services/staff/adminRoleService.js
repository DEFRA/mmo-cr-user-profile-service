import { seededAdminRoles } from '#/services/staff/adminRoleSeed.js'

const collectionName = 'admin-roles'
const projection = { _id: 0 }

export async function createAdminRoleIndexes(db) {
  await db.collection(collectionName).createIndex({ key: 1 }, { unique: true })
}

// Inserts missing roles only, so operator changes to the mapping are never overwritten.
export async function seedAdminRoles(db, roles = seededAdminRoles) {
  await db.collection(collectionName).bulkWrite(
    roles.map((role) => ({
      updateOne: {
        filter: { key: role.key },
        update: { $setOnInsert: role },
        upsert: true
      }
    }))
  )
}

export function listAdminRoles(db) {
  return db
    .collection(collectionName)
    .find({}, { projection, maxTimeMS: 2000 })
    .sort({ key: 1 })
    .limit(100)
    .toArray()
}

export function findAdminRolesByKeys(db, keys) {
  return db
    .collection(collectionName)
    .find({ key: { $in: keys } }, { projection, maxTimeMS: 2000 })
    .sort({ key: 1 })
    .limit(100)
    .toArray()
}

export const byText = (a, b) => a.localeCompare(b)

export function unionCapabilities(roles) {
  return [...new Set(roles.flatMap((role) => role.capabilities))].sort(byText)
}
