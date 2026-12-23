import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  collectTargets,
  deleteProjectionCache,
  deleteSessionArtifact,
  isSessionArtifact,
  parseSessionId,
  projectionCacheDirectory,
} from '../delete-session.js'

test('parseSessionId accepts ordinary ids and rejects paths', () => {
  assert.equal(parseSessionId('session-1234-abcd'), 'session-1234-abcd')
  assert.equal(parseSessionId(''), undefined)
  assert.equal(parseSessionId('../etc/passwd'), undefined)
  assert.equal(parseSessionId('..'), undefined)
  assert.equal(parseSessionId('a/b'), undefined)
  assert.equal(parseSessionId('a\\b'), undefined)
  assert.equal(parseSessionId(42), undefined)
  assert.equal(parseSessionId('imported:conversation-1'), 'imported:conversation-1')
})

test('collectTargets follows only subagent descendants', () => {
  const snapshots = [
    { header: { id: 'root' } },
    { header: { id: 'fork', parentSession: 'root' } },
    { header: { id: 'child', parentSession: 'root', origin: 'subagent' } },
    { header: { id: 'grandchild', parentSession: 'child', origin: 'subagent' } },
    { header: { id: 'unrelated', parentSession: 'other', origin: 'subagent' } },
  ]
  assert.deepEqual(collectTargets('root', snapshots), ['root', 'child', 'grandchild'])
})

test('collectTargets sees live-only subagent headers', () => {
  const live = [{ header: { id: 'child', parentSession: 'root', origin: 'subagent' } }]
  assert.deepEqual(collectTargets('root', [], live), ['root', 'child'])
})

test('isSessionArtifact recognizes log generations and the lock', () => {
  assert.equal(isSessionArtifact('session.v4.jsonl.zstd'), true)
  assert.equal(isSessionArtifact('session.jsonl'), true)
  assert.equal(isSessionArtifact('session.lock'), true)
  assert.equal(isSessionArtifact('notes.txt'), false)
  assert.equal(isSessionArtifact('session.v4.jsonl.zstd.bak'), false)
})

test('deleteSessionArtifact removes recognized files and the directory', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-session-delete-'))
  try {
    const root = join(home, 'sessions', '--project--', 'session-a')
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'session.v4.jsonl.zstd'), 'log')
    await writeFile(join(root, 'session.lock'), '')
    const removed = await deleteSessionArtifact(join(root, 'session.v4.jsonl.zstd'))
    assert.deepEqual(removed.sort(), ['session.lock', 'session.v4.jsonl.zstd'])
    await assert.rejects(readdir(root), error => error.code === 'ENOENT')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('deleteSessionArtifact keeps unrelated files and the directory', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-session-delete-'))
  try {
    const root = join(home, 'session-a')
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'session.v4.jsonl.zstd'), 'log')
    await writeFile(join(root, 'notes.txt'), 'keep')
    await deleteSessionArtifact(join(root, 'session.v4.jsonl.zstd'))
    assert.deepEqual(await readdir(root), ['notes.txt'])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('deleteProjectionCache removes the record and backups only', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-session-delete-'))
  try {
    const env = { DSH_HOME: home }
    const { directory } = projectionCacheDirectory(env)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'session-a.json'), '{}')
    await writeFile(join(directory, 'session-a.json.bak.1'), '{}')
    await writeFile(join(directory, 'session-ab.json'), '{}')
    const removed = await deleteProjectionCache('session-a', undefined, env)
    assert.deepEqual(removed.sort(), ['session-a.json', 'session-a.json.bak.1'])
    assert.deepEqual(await readdir(directory), ['session-ab.json'])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
