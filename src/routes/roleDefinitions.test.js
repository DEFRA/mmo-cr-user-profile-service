import { readFileSync } from 'node:fs'
import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

const fileDefinitions = JSON.parse(
  readFileSync(
    new URL('../data/roles-definitions.json', import.meta.url),
    'utf8'
  )
)

describe('#roleDefinitions route', () => {
  let server
  let kit

  beforeAll(async () => {
    kit = await createEntraTestKit()
    // Dynamic import needed due to config being updated by vitest-mongodb
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    // Let the MongoDB driver's background topology monitor settle before any
    // test stops the server, otherwise a forced client close races an
    // in-flight heartbeat and raises an unhandled rejection unrelated to the
    // behaviour under test.
    await new Promise((resolve) => setTimeout(resolve, 300))
  })

  afterAll(async () => {
    await server.stop({ timeout: 1000 })
  })

  test('Should return only enabled roles and matching capabilities for a known service', async () => {
    const { statusCode, result } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: '/roles-definitions/services/catch-recording'
    })

    expect(statusCode).toBe(200)
    expect(result.schemaVersion).toBe('1.0')
    expect(result.definitionsVersion).toBe(fileDefinitions.definitionsVersion)
    expect(result.serviceId).toBe('catch-recording')

    const expectedRoles = fileDefinitions.roles
      .filter((role) => role.enabled)
      .map((role) => ({
        roleId: role.roleId,
        capabilityIds: role.capabilities
          .filter((capability) => capability.serviceId === 'catch-recording')
          .map((capability) => capability.capabilityId)
      }))
      .filter((role) => role.capabilityIds.length > 0)

    const normalise = (roles) =>
      roles
        .map((role) => ({
          roleId: role.roleId,
          capabilityIds: [...role.capabilityIds].sort()
        }))
        .sort((a, b) => a.roleId.localeCompare(b.roleId))

    expect(normalise(result.roles)).toEqual(normalise(expectedRoles))
  })

  test('Should return an empty role collection for an unknown service', async () => {
    const { statusCode, result } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: '/roles-definitions/services/unknown-service'
    })

    expect(statusCode).toBe(200)
    expect(result.serviceId).toBe('unknown-service')
    expect(result.roles).toEqual([])
  })

  test('Should accept a valid JWT without any capability check (AC-A.6)', async () => {
    const { statusCode } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: '/roles-definitions/services/catch-recording'
    })

    expect(statusCode).toBe(200)
  })

  test('Should accept a valid staff JWT that has no local provisioning', async () => {
    const { statusCode } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('staff') },
      url: '/roles-definitions/services/catch-recording'
    })

    expect(statusCode).toBe(200)
  })

  test('Should reject a request without a token', async () => {
    const { statusCode } = await server.inject({
      method: 'GET',
      url: '/roles-definitions/services/catch-recording'
    })

    expect(statusCode).toBe(401)
  })

  test('Should reject an invalid token', async () => {
    const { statusCode } = await server.inject({
      method: 'GET',
      headers: { authorization: 'Bearer not.a.jwt' },
      url: '/roles-definitions/services/catch-recording'
    })

    expect(statusCode).toBe(401)
  })
})
