// A sent invitation whose expiry has passed reads as expired without a background job
const effectiveInvitationStatus = ({ status, expiresAt }) =>
  status === 'sent' && expiresAt && expiresAt <= new Date() ? 'expired' : status

/**
 * Applies contact-detail protection (PRD U-5): callers without the capability
 * receive null email, telephone and invitation recipient and a restriction flag.
 */
export function toUserRepresentation(user, { canSeeContact }) {
  const representation = {
    id: user.id,
    userNumber: user.userNumber,
    fullName: user.fullName,
    email: canSeeContact ? user.email : null,
    telephone: canSeeContact ? user.telephone : null,
    address: user.address,
    administration: user.administration,
    assistedDigital: user.assistedDigital,
    status: user.status,
    previousStatus: user.previousStatus,
    channel: user.channel,
    createdAt: user.createdAt,
    createdBy: user.createdBy,
    invitation: {
      status: effectiveInvitationStatus(user.invitation),
      sentAt: user.invitation.sentAt,
      sentTo: canSeeContact ? user.invitation.sentTo : null,
      expiresAt: user.invitation.expiresAt
    },
    identity: user.identity
      ? { provider: user.identity.provider, linkedAt: user.identity.linkedAt }
      : null,
    version: user.version,
    updatedAt: user.updatedAt
  }

  // Users created before userVessels existed have no such property
  if (user.userVessels) {
    representation.userVessels = user.userVessels
  }

  return canSeeContact
    ? representation
    : { ...representation, contactDetailsRestricted: true }
}

export function toListItem(user, { canSeeContact, view }) {
  if (view === 'lookup') {
    return {
      id: user.id,
      userNumber: user.userNumber,
      fullName: user.fullName,
      status: user.status
    }
  }

  const item = {
    id: user.id,
    userNumber: user.userNumber,
    fullName: user.fullName,
    email: canSeeContact ? user.email : null,
    telephone: canSeeContact ? user.telephone : null,
    administration: user.administration,
    status: user.status,
    assistedDigital: user.assistedDigital,
    channel: user.channel,
    createdAt: user.createdAt
  }

  return canSeeContact ? item : { ...item, contactDetailsRestricted: true }
}
