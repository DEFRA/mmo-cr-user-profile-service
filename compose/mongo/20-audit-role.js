/* global db */
// Local example of an application role that cannot modify or delete audit events (PRD AC-8.3).
// Production grants are managed by the platform team.
const database = db.getSiblingDB('mmo-cr-user-profile-service')

database.createRole({
  role: 'auditAppendOnly',
  privileges: [
    {
      resource: { db: database.getName(), collection: 'audit-events' },
      actions: ['find', 'insert']
    }
  ],
  roles: []
})
