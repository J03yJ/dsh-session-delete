/*
 * DSH Session Delete
 * Copyright (C) 2026 JoeyJ
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * Permanent Session deletion helpers.
 *
 * DSH deliberately ships no Session-deletion API: stored logs are owned by the
 * Session-persistence backend and accumulate until removed out-of-band, while
 * the Workspace registry only knows how to hide (archive) Sessions. This module
 * performs that out-of-band removal for one conversation and its subagent
 * descendants, and cleans the durable Workspace/projection-cache records that
 * would otherwise keep pointing at it.
 *
 * The Session log stays the source of truth: nothing here rewrites a log. It
 * archives running work first through the Workspace registry's existing
 * stop-and-archive seam, then removes the Session-owned artifact directory.
 */
import { promises as fsp } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

/** A deletion request failed with a stable, user-facing code. */
export class SessionDeleteError extends Error {
  /** @param code - stable code. @param message - operator-readable reason. */
  constructor(code, message) {
    super(message)
    this.name = 'SessionDeleteError'
    this.code = code
  }
}

/** One non-fatal cleanup problem. */
export class SessionDeleteWarning {
  /** @param stage - cleanup stage. @param message - cause. @param sessionId - affected Session. */
  constructor(stage, message, sessionId) {
    this.stage = stage
    this.message = message
    this.sessionId = sessionId
  }
}

/** Session-log file names produced by the shipped JSONL backend, plus its POSIX lock file. */
const SESSION_FILE = /^session(?:\.v\d+)?\.jsonl(?:\.zstd)?(?:\.tmp-[0-9a-f]+)?$/i
const SESSION_LOCK = 'session.lock'

/**
 * @param name - directory entry name.
 * @returns whether the entry belongs to a Session log generation.
 */
export function isSessionArtifact(name) {
  return SESSION_FILE.test(name) || name === SESSION_LOCK
}

/**
 * Collect one Session and every recorded direct/indirect subagent descendant.
 * Ordinary forks can retain a historical `parentSession` id but are independent
 * conversations, so only `origin: 'subagent'` children are followed.
 * @param rootId - the conversation the user asked to delete.
 * @param snapshots - persistence snapshots (each carries a header).
 * @param liveSessions - live Session objects or headers.
 * @returns the root followed by descendants in discovery order.
 */
export function collectTargets(rootId, snapshots = [], liveSessions = []) {
  const headers = []
  for (const snapshot of snapshots) {
    if (snapshot?.header !== undefined) headers.push(snapshot.header)
  }
  for (const session of liveSessions) {
    if (session?.header !== undefined) headers.push(session.header)
    else if (session?.id !== undefined) headers.push(session)
  }
  const targets = new Set([rootId])
  let changed = true
  while (changed) {
    changed = false
    for (const header of headers) {
      if (header?.origin !== 'subagent') continue
      if (typeof header.parentSession !== 'string') continue
      if (!targets.has(header.parentSession) || targets.has(header.id)) continue
      targets.add(header.id)
      changed = true
    }
  }
  return [...targets]
}

/**
 * Remove every Session-log generation in one Session-owned directory and
 * remove the directory itself when nothing else remains. Only recognized
 * Session artifacts are touched, so a misreported path cannot erase unrelated
 * files.
 * @param filePath - `location.path` of the selected stored generation.
 * @param fs - filesystem implementation (injectable for tests).
 * @returns the removed entry names.
 */
export async function deleteSessionArtifact(filePath, fs = fsp) {
  const directory = dirname(filePath)
  let entries
  try {
    entries = await fs.readdir(directory)
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const artifacts = entries.filter(isSessionArtifact)
  for (const name of artifacts) {
    await fs.rm(join(directory, name), { force: true })
  }
  if (artifacts.length > 0) {
    const rest = await fs.readdir(directory).catch(() => [])
    if (rest.length === 0) await fs.rmdir(directory).catch(() => {})
  }
  return artifacts
}

/**
 * Resolve the projection-cache directory used by the shipped storage stack.
 * The optional `DSH_HOME` environment variable wins; otherwise the documented
 * default is `~/.dsh`.
 * @param env - process environment.
 * @returns the cache sessions directory and the home candidate used.
 */
export function projectionCacheDirectory(env = process.env) {
  const configured = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim() !== ''
    ? env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  return { home: configured, directory: join(configured, 'storages', 'session_projcache', 'sessions') }
}

/**
 * Delete one Session's persisted projection checkpoints, including invalid
 * records the cache moved aside. Absence is success.
 * @param sessionId - Session id; must be a single path segment.
 * @param fs - filesystem implementation (injectable for tests).
 * @param env - process environment.
 * @returns the removed file names.
 */
export async function deleteProjectionCache(sessionId, fs = fsp, env = process.env) {
  if (basename(sessionId) !== sessionId) return []
  const { directory } = projectionCacheDirectory(env)
  let entries
  try {
    entries = await fs.readdir(directory)
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const removed = []
  for (const name of entries) {
    if (name !== `${sessionId}.json` && !name.startsWith(`${sessionId}.json.bak.`)) continue
    await fs.rm(join(directory, name), { force: true })
    removed.push(name)
  }
  return removed
}

/**
 * Validate an untrusted wire value used as an exact Session lookup key.
 * The log path always comes from persistence, never from this string; the
 * remaining checks keep the value usable as the projection-cache file name.
 * @param value - untrusted wire value.
 * @returns the exact Session id, or undefined when it cannot be one path segment.
 */
export function parseSessionId(value) {
  if (typeof value !== 'string') return undefined
  if (value.length === 0 || value.length > 256) return undefined
  if (value === '.' || value === '..') return undefined
  if (value.includes('/') || value.includes('\\') || value.includes('\0')) return undefined
  if (basename(value) !== value) return undefined
  return value
}

/** @param persistence - Session persistence service. @returns stored snapshots, or none when listing fails. */
async function listSnapshots(persistence) {
  try {
    const snapshots = await persistence.list()
    return Array.isArray(snapshots) ? snapshots : []
  } catch {
    return []
  }
}

/** @param service - service-like object exposing `list`. @returns live Agents, or none. */
function liveAgents(service) {
  try {
    if (service === undefined || typeof service.list !== 'function') return []
    const agents = service.list()
    return Array.isArray(agents) ? agents : []
  } catch {
    return []
  }
}

/** @param ctx - Host context. @param id - Session id. @returns whether the Host has it live. */
function isLive(ctx, id) {
  const sessions = ctx.get('sessions')
  if (sessions !== undefined && typeof sessions.get === 'function' && sessions.get(id) !== undefined) return true
  const agents = ctx.get('agents')
  return agents !== undefined && typeof agents.get === 'function' && agents.get(id) !== undefined
}

/**
 * Wait briefly for cancelled live work to settle before its files disappear.
 * A tool that ignores cancellation must not block permanent deletion forever,
 * so the wait is bounded.
 * @param agents - Agent registry service, when composed.
 * @param targets - Session ids being deleted.
 * @param timeoutMs - upper bound for the whole wait.
 */
async function settleLiveAgents(agents, targets, timeoutMs = 3000) {
  if (agents === undefined || typeof agents.get !== 'function' || targets.length === 0) return
  const waits = []
  for (const target of targets) {
    const agent = agents.get(target)
    if (agent === undefined || typeof agent.whenIdle !== 'function') continue
    try {
      waits.push(Promise.resolve(agent.whenIdle()).catch(() => {}))
    } catch {
      // A driver that throws while settling must not block deletion.
    }
  }
  if (waits.length === 0) return
  let timer
  const timeout = new Promise(resolve => {
    timer = setTimeout(resolve, timeoutMs)
    timer.unref?.()
  })
  try {
    await Promise.race([Promise.allSettled(waits), timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Permanently delete one stored conversation.
 *
 * The operation:
 * 1. resolves the root and its subagent descendants from live and persisted state;
 * 2. asks the Workspace registry to stop running work and archive each target,
 *    which gates further model steps and hides a still-live Agent;
 * 3. flushes persistence, removes every Session-log generation and projection
 *    checkpoint, and detaches Workspace accounts.
 *
 * A target that is still live in the current Host process keeps its archive mark
 * (so it stays hidden and cannot run again); the durable log is gone, so a
 * restart cannot recover it.
 * @param ctx - Host context with persistence, Workspace, Session, and Agent services.
 * @param sessionId - exact stored conversation id.
 * @returns deletion report.
 */
export async function deleteSession(ctx, sessionId) {
  const persistence = ctx.get('sessionPersistence')
  if (persistence === undefined) {
    throw new SessionDeleteError('session/delete-unavailable', 'Session persistence is not configured.')
  }
  const workspaces = ctx.get('workspaceRegistry')
  const agents = ctx.get('agents')
  const sessions = ctx.get('sessions')

  const snapshots = await listSnapshots(persistence)
  const byId = new Map(snapshots.map(snapshot => [snapshot.header.id, snapshot]))
  let rootSnapshot = byId.get(sessionId)
  const rootIsLive = isLive(ctx, sessionId)
  if (rootSnapshot === undefined && !rootIsLive) {
    try {
      rootSnapshot = await persistence.stat(sessionId)
      byId.set(sessionId, rootSnapshot)
    } catch (error) {
      if (error?.name === 'SessionPersistenceNotFoundError') {
        throw new SessionDeleteError('session/not-found', `No stored conversation named "${sessionId}".`)
      }
      throw error
    }
  }
  if (rootSnapshot === undefined && !rootIsLive) {
    throw new SessionDeleteError('session/not-found', `No stored conversation named "${sessionId}".`)
  }

  const liveSessions = []
  for (const agent of liveAgents(agents)) {
    if (agent?.session !== undefined) liveSessions.push(agent.session)
  }
  if (sessions !== undefined && typeof sessions.list === 'function') {
    try {
      for (const session of sessions.list()) liveSessions.push(session)
    } catch {
      // A live-session enumeration failure must not block stored deletion.
    }
  }

  const targets = collectTargets(sessionId, snapshots, liveSessions)
  const liveTargets = new Set(targets.filter(target => isLive(ctx, target)))
  const warnings = []

  // Stop running work and archive first: this gates every further model step,
  // hides an Agent that cannot yet be disposed, and clears a pin in one write.
  const archived = new Set()
  if (workspaces !== undefined) {
    for (const target of targets) {
      try {
        await workspaces.archiveSession(target, { stopActivity: true })
        archived.add(target)
      } catch (error) {
        if (error?.name === 'WorkspaceUnknownSessionError') continue
        warnings.push(new SessionDeleteWarning('archive', String(error?.message ?? error), target))
      }
    }
  }

  if (liveTargets.size > 0) await settleLiveAgents(agents, [...liveTargets])

  // Drain buffered live events before their files disappear.
  try {
    if (typeof persistence.flush === 'function') await persistence.flush()
  } catch (error) {
    warnings.push(new SessionDeleteWarning('flush', String(error?.message ?? error)))
  }

  const artifactFailures = []
  for (const target of targets) {
    let snapshot = byId.get(target)
    if (snapshot === undefined) {
      try {
        snapshot = await persistence.stat(target)
      } catch (error) {
        if (error?.name !== 'SessionPersistenceNotFoundError') {
          warnings.push(new SessionDeleteWarning('stat', String(error?.message ?? error), target))
        }
      }
    }
    const location = snapshot?.location
    if (typeof location?.path === 'string' && location.path.length > 0) {
      try {
        await deleteSessionArtifact(location.path)
      } catch (error) {
        artifactFailures.push(new SessionDeleteWarning('artifact', String(error?.message ?? error), target))
      }
    }
    try {
      await deleteProjectionCache(target)
    } catch (error) {
      warnings.push(new SessionDeleteWarning('cache', String(error?.message ?? error), target))
    }
  }
  warnings.push(...artifactFailures)

  if (artifactFailures.length > 0) {
    const detail = artifactFailures.map(entry => `${entry.sessionId}: ${entry.message}`).join('; ')
    throw new SessionDeleteError(
      'session/delete-partial',
      `The stored history could not be fully removed (${detail}). The conversation remains archived and hidden; restart DSH and retry.`,
    )
  }

  // Workspace accounts and pin/archive membership no longer name a conversation
  // that exists. A still-live target keeps its archive mark so the in-memory
  // Agent stays hidden for the rest of this process.
  if (workspaces !== undefined) {
    let workspaceList = []
    try {
      workspaceList = workspaces.list()
    } catch (error) {
      warnings.push(new SessionDeleteWarning('workspace-list', String(error?.message ?? error)))
    }
    for (const target of targets) {
      for (const workspace of workspaceList) {
        if (!workspace.sessionIds.includes(target)) continue
        try {
          await workspace.detachSession(target)
        } catch (error) {
          warnings.push(new SessionDeleteWarning('detach', String(error?.message ?? error), target))
        }
      }
      if (!liveTargets.has(target)) {
        try {
          await workspaces.unarchiveSession(target)
        } catch (error) {
          warnings.push(new SessionDeleteWarning('unarchive', String(error?.message ?? error), target))
        }
        try {
          await workspaces.unpinSession(target)
        } catch (error) {
          if (error?.name !== 'WorkspaceUnknownSessionError') {
            warnings.push(new SessionDeleteWarning('unpin', String(error?.message ?? error), target))
          }
        }
      }
    }
  } else if (liveTargets.size > 0) {
    warnings.push(new SessionDeleteWarning('archive', 'Workspace registry is unavailable; a live Session may remain listed.', sessionId))
  }

  return {
    deleted: targets,
    live: [...liveTargets],
    archived: [...archived],
    warnings: warnings.map(entry => ({ stage: entry.stage, message: entry.message, sessionId: entry.sessionId })),
  }
}
