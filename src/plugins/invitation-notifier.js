import { config } from '#/config.js'
import { createInvitationNotifier } from '#/services/notifications/invitationNotifier.js'

export const invitationNotifier = {
  plugin: {
    name: 'invitation-notifier',
    register: (server) => {
      server.app.invitationNotifier = createInvitationNotifier(
        config.get('invitations.notifier'),
        server.logger
      )
    }
  }
}
