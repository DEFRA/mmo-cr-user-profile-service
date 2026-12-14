import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

import Boom from '@hapi/boom'

vi.mock('#/services/userRoles/userRoleService.js', () => ({
  getRolesForUser: vi.fn(() => {
    throw Boom.internal('Mock user-role assignment data is invalid')
  })
}))

describe('#userRoles route (data failure)', () => {
  let server
  let kit

  beforeAll(async () => {
    kit = await createEntraTestKit()
    // Dynamic import needed due to config being updated by vitest-mongodb
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))
  })

  afterAll(async () => {
    await server.stop({ timeout: 1000 })
  })

  test('Should return a safe 500 response when mock data cannot be loaded or validated', async () => {
    const { statusCode, result } = await server.inject({
      method: 'GET',
      headers: { authorization: await kit.bearer('user') },
      url: '/users/77964ce1-f9f4-4616-9ef3-30436204747d/roles'
    })

    expect(statusCode).toBe(500)
    expect(result).toEqual({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'An internal server error occurred'
    })
    expect(JSON.stringify(result)).not.toMatch(/\/Users\/|\/src\/|node_modules/)
  })
})
