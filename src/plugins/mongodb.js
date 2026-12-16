import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import { config } from '#/config.js'
import { logError, logInfo } from '#/common/helpers/logging/trace-log.js'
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

const LOG_JOURNEY = 'SERVICE-LIFECYCLE'
const LOG_ENTITY = 'MONGODB'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'

export const mongoDb = {
  plugin: {
    name: 'mongodb',
    version: '1.0.0',
    register: async function (server, options) {
      let client
      let db
      let locker

      try {
        logInfo({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'register',
          message: 'STARTING',
          logger: server.logger
        })

        client = await MongoClient.connect(options.mongoUrl, {
          ...options.mongoOptions
        })

        db = client.db(options.databaseName)
        locker = new LockManager(db.collection('mongo-locks'))

        await createIndexes(db)
        await seedAdminRoles(db)
        await seedInitialServiceManagers(
          db,
          config.get('staff.initialServiceManagers')
        )

        logInfo({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'register',
          message: SUCCESS,
          logger: server.logger
        })
      } catch (error) {
        logError({
          journey: LOG_JOURNEY,
          entity: LOG_ENTITY,
          fn: 'register',
          message: FAILURE,
          error,
          logger: server.logger
        })
        throw error
      }

      server.decorate('server', 'mongoClient', client)
      server.decorate('server', 'db', db)
      server.decorate('server', 'locker', locker)
      server.decorate('request', 'db', () => db, { apply: true })
      server.decorate('request', 'locker', () => locker, { apply: true })

      server.events.on('stop', async () => {
        try {
          await client.close(true)
          logInfo({
            journey: LOG_JOURNEY,
            entity: LOG_ENTITY,
            fn: 'onStop',
            message: SUCCESS,
            logger: server.logger
          })
        } catch (error) {
          logError({
            journey: LOG_JOURNEY,
            entity: LOG_ENTITY,
            fn: 'onStop',
            message: FAILURE,
            error,
            logger: server.logger
          })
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
