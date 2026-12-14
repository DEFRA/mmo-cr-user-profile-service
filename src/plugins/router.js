import { health } from '#/routes/health.js'
import { example } from '#/routes/example.js'
import { identity } from '#/routes/identity.js'
import { userRoles } from '#/routes/userRoles.js'
import { staff } from '#/routes/staff.js'
import { users } from '#/routes/users.js'
import { userLifecycle } from '#/routes/userLifecycle.js'
import { notes } from '#/routes/notes.js'
import { serviceNotice } from '#/routes/serviceNotice.js'
import { assistedAccess } from '#/routes/assistedAccess.js'
import { audit } from '#/routes/audit.js'
import { vesselLinks } from '#/routes/vesselLinks.js'
import { roleDefinitions } from '#/routes/roleDefinitions.js'

export const router = {
  plugin: {
    name: 'router',
    register: (server, _options) => {
      server.route(
        [health, identity, userRoles, roleDefinitions]
          .concat(example)
          .concat(staff)
          .concat(users)
          .concat(userLifecycle)
          .concat(vesselLinks)
          .concat(audit)
          .concat(notes)
          .concat(serviceNotice)
          .concat(assistedAccess)
      )
    }
  }
}
