import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

const dictionaries = new Map()
const menuContributions = []
const slotRegistrations = []
const notifications = []

function interpolate(template, params = {}) {
  return String(template).replace(/\{(\w+)\}/gu, (_, key) => params[key] ?? `{${key}}`)
}

const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  Fragment: Symbol('Fragment'),
  useState: value => [value, () => {}],
  useEffect: () => {},
  useRef: value => ({ current: value }),
  useCallback: fn => fn,
}

globalThis.window = {
  __ModuleLoader__: {
    load({ id, factory }) {
      globalThis.__loadedPlugin = { id, plugin: factory(require => {
        if (require === 'react') return React
        throw new Error(`unexpected require: ${require}`)
      }) }
    },
  },
}

await import(pathToFileURL(join(here, '..', 'client.js')).href)
const { id, plugin } = globalThis.__loadedPlugin

function makeContext(overrides = {}) {
  const sessions = overrides.sessions ?? {
    list: { getSnapshot: () => ({ byId: {} }) },
    refresh: async () => {},
  }
  const uiWorkspace = overrides.uiWorkspace ?? { startSession: () => {} }
  const ctx = {
    effect(fn) { return fn() },
    locale: {
      register(namespace, dictionariesForLocale) {
        dictionaries.set(namespace, dictionariesForLocale)
        return () => {}
      },
      bind(namespace) {
        return (key, params) => interpolate(dictionaries.get(namespace)?.en?.[key] ?? key, params)
      },
    },
    contextMenus: {
      register(contribution) {
        menuContributions.push(contribution)
        return () => {}
      },
      notify(text, success) {
        notifications.push({ text, success })
      },
    },
    slots: {
      inject(name, register) {
        return register()
      },
      register(options, component) {
        slotRegistrations.push({ options, component })
        return () => {}
      },
    },
    get(name) {
      if (name === 'sessions') return sessions
      if (name === 'uiWorkspace') return uiWorkspace
      return undefined
    },
  }
  return ctx
}

test('client factory registers two menu actions and one overlay', async () => {
  const ctx = makeContext()
  plugin.apply(ctx)
  assert.equal(id, '@local/dsh-session-delete')
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'contextMenus'])
  assert.equal(menuContributions.length, 2)
  assert.deepEqual(menuContributions.map(entry => entry.target).sort(), ['session', 'sessionHeader'])
  assert.ok(menuContributions.every(entry => entry.order === 700))
  assert.equal(slotRegistrations.length, 1)
  assert.equal(slotRegistrations[0].options.name, 'shell.overlay')
  assert.equal(slotRegistrations[0].options.locale, 'sessionDelete')

  const row = menuContributions.find(entry => entry.target === 'session')
  const [action] = row.resolve({ sessionId: 'session-a', displayTitle: 'A conversation' })
  assert.equal(action.label, 'Delete conversation')
  assert.equal(action.danger, true)
  assert.equal(action.separatorBefore, true)
  action.run()
  const face = slotRegistrations[0].options.inject()
  assert.equal(face.store.get().open, true)
  assert.equal(face.store.get().title, 'A conversation')

  const header = menuContributions.find(entry => entry.target === 'sessionHeader')
  const [headerAction] = header.resolve({ sessionId: 'session-a' })
  headerAction.run()
  assert.equal(face.store.get().open, true)
})

test('confirm posts the Session id, navigates from an open Session, and refreshes', async () => {
  menuContributions.length = 0
  slotRegistrations.length = 0
  notifications.length = 0
  let started = 0
  let refreshed = 0
  let posted
  globalThis.fetch = async (url, options) => {
    posted = { url, body: JSON.parse(options.body) }
    return { ok: true, status: 200, json: async () => ({ ok: true, deleted: ['session-a'] }) }
  }
  const ctx = makeContext({
    sessions: {
      list: { getSnapshot: () => ({ byId: { 'session-a': { retainedBy: { mainView: 1 } } } }) },
      refresh: async () => { refreshed += 1 },
    },
    uiWorkspace: { startSession: () => { started += 1 } },
  })
  plugin.apply(ctx)
  const face = slotRegistrations[0].options.inject()
  const row = menuContributions.find(entry => entry.target === 'session')
  row.resolve({ sessionId: 'session-a', displayTitle: 'A' })[0].run()
  await face.confirm()

  assert.equal(posted.url, '/api/session-delete')
  assert.deepEqual(posted.body, { sessionId: 'session-a' })
  assert.equal(started, 1)
  assert.equal(refreshed, 1)
  assert.equal(face.store.get().open, false)
  assert.equal(notifications.at(-1).success, true)
})

test('a failed response keeps the dialog open with the Host message', async () => {
  menuContributions.length = 0
  slotRegistrations.length = 0
  notifications.length = 0
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ ok: false, error: 'session/delete-partial', message: 'disk is busy' }),
  })
  const ctx = makeContext()
  plugin.apply(ctx)
  const face = slotRegistrations[0].options.inject()
  const row = menuContributions.find(entry => entry.target === 'session')
  row.resolve({ sessionId: 'session-a', displayTitle: 'A' })[0].run()
  await face.confirm()

  assert.equal(face.store.get().open, true)
  assert.equal(face.store.get().busy, false)
  assert.equal(face.store.get().error, 'disk is busy')
  assert.equal(notifications.at(-1).success, false)
})
