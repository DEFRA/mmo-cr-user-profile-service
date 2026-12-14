import { apiError } from '#/common/helpers/api-error.js'

const HTTP_SERVICE_UNAVAILABLE = 503

export const referenceDataUnavailable = () =>
  apiError(
    HTTP_SERVICE_UNAVAILABLE,
    'REFERENCE_DATA_UNAVAILABLE',
    'Vessel reference data is temporarily unavailable'
  )

/**
 * Port for the Reference Data Service. The HTTP contract, URL and credential
 * are not yet approved, so the default fails closed. A real adapter must
 * implement `getVessel(vesselId)` returning `{ id, name, pln, rss, active }`
 * or `null` when the vessel does not exist.
 */
export function createReferenceDataClient() {
  return {
    getVessel: async () => {
      throw referenceDataUnavailable()
    }
  }
}
