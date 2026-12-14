import { randomUUID } from 'node:crypto'

const collectionName = 'audit-events'

/**
 * Minimal append-only audit write used by business operations. The public
 * ingestion and query contracts are completed in a later phase. Events never
 * carry contact details, tokens or free text.
 */
export async function recordAuditEvent(
  db,
  { action, recordType, recordId, performedBy, subject = null, details = null }
) {
  await db.collection(collectionName).insertOne({
    eventId: randomUUID(),
    occurredAt: new Date(),
    action,
    recordType,
    recordId,
    performedBy,
    subject,
    details
  })
}
