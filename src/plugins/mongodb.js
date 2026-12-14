import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import { config } from '#/config.js'
import {
  createAdminRoleIndexes,
  seedAdminRoles
} from '#/services/staff/adminRoleService.js'
import {
  createStaffIndexes,
  seedInitialServiceManagers
} from '#/services/staff/staffService.js'
import { createInvitationIndexes } from '#/services/invitations/invitationService.js'
import { createVesselLinkIndexes } from '#/services/vesselLinks/vesselLinkService.js'
import { createAuditIndexes } from '#/services/audit/auditService.js'
import { createAssistedAccessIndexes } from '#/services/assistedAccess/assistedAccessService.js'
import { createNoteIndexes } from '#/services/notes/noteService.js'
import { createUserIndexes } from '#/services/users/userService.js'

export const mongoDb = {
  plugin: {
    name: 'mongodb',
    version: '1.0.0',
    register: async function (server, options) {
      server.logger.info('Setting up MongoDb')

      const client = await MongoClient.connect(options.mongoUrl, {
        ...options.mongoOptions
      })

      const databaseName = options.databaseName
      const db = client.db(databaseName)
      const locker = new LockManager(db.collection('mongo-locks'))

      await createIndexes(db)
      await seedAdminRoles(db)
      await seedInitialServiceManagers(
        db,
        config.get('staff.initialServiceManagers')
      )

      server.logger.info(`MongoDb connected to ${databaseName}`)

      server.decorate('server', 'mongoClient', client)
      server.decorate('server', 'db', db)
      server.decorate('server', 'locker', locker)
      server.decorate('request', 'db', () => db, { apply: true })
      server.decorate('request', 'locker', () => locker, { apply: true })

      server.events.on('stop', async () => {
        server.logger.info('Closing Mongo client')
        try {
          await client.close(true)
        } catch (e) {
          server.logger.error(e, 'failed to close mongo client')
        }
      })
    }
  }
}

async function createIndexes(db) {
  await db.collection('mongo-locks').createIndex({ id: 1 })

  await createAdminRoleIndexes(db)
  await createStaffIndexes(db)
  await createUserIndexes(db)
  await createInvitationIndexes(db)
  await createVesselLinkIndexes(db)
  await createAuditIndexes(db)
  await createNoteIndexes(db)
  await createAssistedAccessIndexes(db)

  // Example of how to create a mongodb index. Remove as required
  await db.collection('example-data').createIndex({ id: 1 })
}
