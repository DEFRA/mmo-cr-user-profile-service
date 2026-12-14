import { createReferenceDataClient } from '#/services/referenceData/referenceDataClient.js'

export const referenceDataClient = {
  plugin: {
    name: 'reference-data-client',
    register: (server) => {
      server.app.referenceDataClient = createReferenceDataClient()
    }
  }
}
