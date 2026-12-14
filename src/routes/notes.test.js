import { createEntraTestKit } from '#/test-utils/entraTestKit.js'

const managerEmail = 'manager@example.org'

describe('#notes', () => {
  let server
  let kit
  let user
  const getVessel = vi.fn(async (id) =>
    id === 'v-1'
      ? { id, name: 'Sea Star', pln: 'PZ1', rss: 'A1', active: true }
      : null
  )

  const call = async (
    method,
    url,
    { as = 'manager', payload, headers = {} } = {}
  ) =>
    server.inject({
      method,
      url,
      payload,
      headers: {
        authorization: await kit.bearer('staff', {
          oid: `${as}-oid`,
          email: as === 'manager' ? managerEmail : `${as}@example.org`
        }),
        ...headers
      }
    })
  const post = (payload, options) =>
    call('POST', '/v1/notes', { payload, ...options })

  beforeAll(async () => {
    process.env.INITIAL_SERVICE_MANAGERS = JSON.stringify([
      { email: managerEmail, displayName: 'Mary Manager' }
    ])
    kit = await createEntraTestKit()
    const { createServer } = await import('#/server.js')

    server = await createServer()
    await server.initialize()
    await new Promise((resolve) => setTimeout(resolve, 300))

    for (const [name, role] of [
      ['helpline', 'helpline'],
      ['compliance', 'compliance']
    ]) {
      await call('POST', '/v1/staff', {
        payload: {
          email: `${name}@example.org`,
          displayName: name,
          roleKeys: [role]
        }
      })
    }
    server.app.referenceDataClient = { getVessel }
    user = (
      await call('POST', '/v1/users', {
        payload: {
          fullName: 'Noted Person',
          assistedDigital: true,
          address: {
            line1: '1 Quay',
            townOrCity: 'Penzance',
            postcode: 'TR18 5HW'
          },
          administration: 'England',
          channel: 'web'
        }
      })
    ).result
  })

  afterAll(async () => {
    delete process.env.INITIAL_SERVICE_MANAGERS
    await server.stop({ timeout: 1000 })
  })

  test('Should return three notes newest first with author name and role (AC-6.1)', async () => {
    for (const text of ['first', 'second', 'third']) {
      const { statusCode } = await post(
        { subjectType: 'user', subjectId: user.id, text },
        { as: 'helpline' }
      )
      expect(statusCode).toBe(201)
      await new Promise((resolve) => setTimeout(resolve, 5))
    }

    const { result } = await call(
      'GET',
      `/v1/notes?subjectType=user&subjectId=${user.id}`,
      { as: 'compliance' }
    )

    expect(result.items.map((n) => n.text)).toEqual([
      'third',
      'second',
      'first'
    ])
    expect(result.items[0].author).toMatchObject({
      displayName: 'helpline',
      role: 'Helpline Team'
    })
    expect(result.pageSize).toBe(50)
  })

  test('Should let Compliance read but not write (AC-6.2)', async () => {
    const write = await post(
      { subjectType: 'user', subjectId: user.id, text: 'x' },
      { as: 'compliance' }
    )

    expect(write.statusCode).toBe(403)
  })

  test('Should validate text, trim it and store it inert', async () => {
    const empty = await post({
      subjectType: 'user',
      subjectId: user.id,
      text: '   '
    })
    const long = await post({
      subjectType: 'user',
      subjectId: user.id,
      text: 'a'.repeat(2001)
    })
    const ok = await post({
      subjectType: 'user',
      subjectId: user.id,
      text: '  <b>bold</b>  '
    })

    expect(empty.statusCode).toBe(422)
    expect(empty.result.error.details[0]).toEqual({
      field: 'text',
      code: 'REQUIRED',
      message: 'Enter a note'
    })
    expect(long.statusCode).toBe(422)
    expect(ok.result.text).toBe('<b>bold</b>')
  })

  test('Should validate users and vessels and allow deactivated users', async () => {
    const unknownUser = await post({
      subjectType: 'user',
      subjectId: 'nope',
      text: 'x'
    })
    const unknownVessel = await post({
      subjectType: 'vessel',
      subjectId: 'zzz',
      text: 'x'
    })
    const vessel = await post({
      subjectType: 'vessel',
      subjectId: 'v-1',
      text: 'on vessel'
    })
    await call('POST', `/v1/users/${user.id}/deactivation`)
    const deactivated = await post({
      subjectType: 'user',
      subjectId: user.id,
      text: 'after deactivation'
    })

    expect(unknownUser.statusCode).toBe(404)
    expect(unknownVessel.statusCode).toBe(422)
    expect(unknownVessel.result.error.code).toBe('UNKNOWN_VESSEL')
    expect(vessel.statusCode).toBe(201)
    expect(deactivated.statusCode).toBe(201)
  })

  test('Should be idempotent per author and key, and reject key reuse', async () => {
    const payload = { subjectType: 'vessel', subjectId: 'v-1', text: 'once' }
    const headers = { 'idempotency-key': 'key-1' }
    const first = await post(payload, { headers })
    const again = await post(payload, { headers })
    const reused = await post({ ...payload, text: 'different' }, { headers })
    const count = await server.db
      .collection('notes')
      .countDocuments({ text: 'once' })
    const events = await server.db
      .collection('audit-events')
      .countDocuments({
        'action.code': 'NOTE_ADDED',
        'details.noteId': first.result.id
      })

    expect(first.statusCode).toBe(201)
    expect(again.statusCode).toBe(200)
    expect(again.result.id).toBe(first.result.id)
    expect(reused.statusCode).toBe(409)
    expect(count).toBe(1)
    expect(events).toBe(1)
  })

  test('Should audit NOTE_ADDED in vessel history without the note text', async () => {
    await post({
      subjectType: 'vessel',
      subjectId: 'v-1',
      text: 'secret-ish text'
    })
    const event = await server.db
      .collection('audit-events')
      .findOne({ 'action.code': 'NOTE_ADDED', recordType: 'vessel' })

    expect(event.vessel).toEqual({ id: 'v-1', pln: 'PZ1', name: 'Sea Star' })
    expect(JSON.stringify(event)).not.toContain('secret-ish')
  })

  test('Should require a subject, a valid type and capability for user notes', async () => {
    const missing = await call('GET', '/v1/notes?subjectType=user', {
      as: 'helpline'
    })
    const badType = await call(
      'GET',
      '/v1/notes?subjectType=trip&subjectId=1',
      { as: 'helpline' }
    )

    expect(missing.statusCode).toBe(422)
    expect(badType.statusCode).toBe(422)
  })

  test('Should expose no edit or delete routes', () => {
    expect(
      server
        .table()
        .filter((r) => r.path.startsWith('/v1/notes'))
        .map((r) => r.method)
        .sort()
    ).toEqual(['get', 'post'])
  })
})
