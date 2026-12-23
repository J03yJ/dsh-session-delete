import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, stat, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { deleteSession } from '../delete-session.js'

/**
 * Build a fake Host context around real temporary session files.
 * @param options - live target ids and stored snapshots.
 */
async function fixture({ live = [], snapshots = [] } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-delete-flow-'))
  const project = join(home, 'sessions', '--project--')
  const snapshotsWithPaths = []
  for (const snapshot of snapshots) {
    if (snapshot.location === undefined) {
      const directory = join(project, snapshot.header.id)
      await mkdir(directory, { recursive: true })
      const file = join(directory, 'session.v4.jsonl.zstd')
      await writeFile(file, 'log')
      snapshotsWithPaths.push({ ...snapshot, location: { kind: 'jsonl', path: file } })
    } else {
      snapshotsWithPaths.push(snapshot)
    }
  }
  const cache = join(home, 'storages', 'session_projcache', 'sessions')
  await mkdir(cache, { recursive: true })
  const workspace = {
    sessionIds: snapshots.map(snapshot => snapshot.header.id),
    detached: [],
    async detachSession(id) { this.detached.push(id); this.sessionIds = this.sessionIds.filter(value => value !== id) },
  }
  const calls = { archived: [], unarchived: [], unpinned: [], flushed: 0 }
  const workspaces = {
    list: () => [workspace],
    async archiveSession(id) { calls.archived.push(id) },
    async unarchiveSession(id) { calls.unarchived.push(id) },
    async unpinSession(id) { calls.unpinned.push(id) },
  }
  const persistence = {
    async list() { return snapshotsWithPaths },
    async stat(id) {
      const found = snapshotsWithPaths.find(snapshot => snapshot.header.id === id)
      if (found === undefined) {
        const error = new Error('not found')
        error.name = 'SessionPersistenceNotFoundError'
        throw error
      }
      return found
    },
    async flush() { calls.flushed += 1 },
  }
  const sessions = {
    get: id => live.includes(id) ? { id, header: { id } } : undefined,
    list: () => [],
  }
  const ctx = {
    get(name) {
      if (name === 'sessionPersistence') return persistence
      if (name === 'workspaceRegistry') return workspaces
      if (name === 'sessions') return sessions
      if (name === 'agents') return undefined
      return undefined
    },
    logger: { warn() {}, error() {} },
  }
  return { home, cache, workspace, calls, ctx, snapshotsWithPaths }
}

test('cold deletion removes logs, cache, account, pin, and archive membership', async () => {
  const previous = process.env.DSH_HOME
  const env = await fixture({ snapshots: [{ header: { id: 'session-a', cwd: 'C:\\work' } }] })
  process.env.DSH_HOME = env.home
  try {
    await writeFile(join(env.cache, 'session-a.json'), '{}')
    await writeFile(join(env.cache, 'session-other.json'), '{}')
    const result = await deleteSession(env.ctx, 'session-a')
    assert.deepEqual(result.deleted, ['session-a'])
    assert.deepEqual(result.live, [])
    assert.deepEqual(env.calls.archived, ['session-a'])
    assert.deepEqual(env.calls.unarchived, ['session-a'])
    assert.deepEqual(env.calls.unpinned, ['session-a'])
    assert.deepEqual(env.workspace.detached, ['session-a'])
    await assert.rejects(stat(join(env.home, 'sessions', '--project--', 'session-a')), error => error.code === 'ENOENT')
    assert.deepEqual(await readdir(env.cache), ['session-other.json'])
  } finally {
    process.env.DSH_HOME = previous
    await rm(env.home, { recursive: true, force: true })
  }
})

test('live deletion keeps the archive mark and skips unarchive/unpin', async () => {
  const previous = process.env.DSH_HOME
  const env = await fixture({
    live: ['session-live'],
    snapshots: [{ header: { id: 'session-live', cwd: 'C:\\work' } }],
  })
  process.env.DSH_HOME = env.home
  try {
    const result = await deleteSession(env.ctx, 'session-live')
    assert.deepEqual(result.live, ['session-live'])
    assert.deepEqual(env.calls.archived, ['session-live'])
    assert.deepEqual(env.calls.unarchived, [])
    assert.deepEqual(env.calls.unpinned, [])
    assert.deepEqual(env.workspace.detached, ['session-live'])
  } finally {
    process.env.DSH_HOME = previous
    await rm(env.home, { recursive: true, force: true })
  }
})

test('subagent descendants are deleted with their parent but forks are kept', async () => {
  const previous = process.env.DSH_HOME
  const env = await fixture({
    snapshots: [
      { header: { id: 'session-root', cwd: 'C:\\work' } },
      { header: { id: 'session-child', cwd: 'C:\\work', parentSession: 'session-root', origin: 'subagent' } },
      { header: { id: 'session-fork', cwd: 'C:\\work', parentSession: 'session-root' } },
    ],
  })
  process.env.DSH_HOME = env.home
  try {
    const result = await deleteSession(env.ctx, 'session-root')
    assert.deepEqual(result.deleted.sort(), ['session-child', 'session-root'])
    await assert.rejects(stat(join(env.home, 'sessions', '--project--', 'session-child')), error => error.code === 'ENOENT')
    await assert.doesNotReject(stat(join(env.home, 'sessions', '--project--', 'session-fork')))
  } finally {
    process.env.DSH_HOME = previous
    await rm(env.home, { recursive: true, force: true })
  }
})

test('unknown cold session is rejected', async () => {
  const env = await fixture()
  await assert.rejects(deleteSession(env.ctx, 'session-missing'), error => error.code === 'session/not-found')
  await rm(env.home, { recursive: true, force: true })
})
