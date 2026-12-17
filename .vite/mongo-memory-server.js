import { afterAll } from 'vitest'
import { setup, teardown } from 'vitest-mongodb'

// Start the in-memory Mongo at module load (not in beforeAll) so MONGO_URI is set before any
// test-file import chain (e.g. the logging utility -> config.js) loads the convict config.
await setup({
  binary: {
    version: 'latest'
  },
  serverOptions: {},
  autoStart: false
})
process.env.MONGO_URI = globalThis.__MONGO_URI__

afterAll(async () => {
  await teardown()
})
