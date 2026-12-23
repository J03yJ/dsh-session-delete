/*
 * DSH Session Delete
 * Copyright (C) 2026 JoeyJ
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * Host half of the Session-delete bundle.
 *
 * Registers one authenticated exact route, `POST /api/session-delete`, on the
 * Connection Fetch channel. The browser UI calls it with `{ sessionId }`; the
 * helper module owns the destructive work.
 */
import {
  deleteSession,
  parseSessionId,
  SessionDeleteError,
} from './delete-session.js'

const ROUTE = '/api/session-delete'
const MAX_BODY_BYTES = 16 * 1024

/** @param status - HTTP status. @param body - JSON-serializable payload. @returns a no-store JSON response. */
function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

/**
 * Read a small JSON body without buffering unbounded input.
 * @param request - authenticated Fetch request.
 * @returns parsed JSON object, or undefined when invalid.
 */
async function readJson(request) {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return undefined
  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) return undefined
  try {
    const value = JSON.parse(text)
    return value !== null && typeof value === 'object' ? value : undefined
  } catch {
    return undefined
  }
}

/**
 * @param ctx - Host context.
 * @param request - authenticated request.
 * @returns the deletion response.
 */
async function handle(ctx, request) {
  if (request.method !== 'POST') {
    return json(405, { ok: false, error: 'method-not-allowed', message: 'Use POST.' })
  }
  const body = await readJson(request)
  if (body === undefined) {
    return json(400, { ok: false, error: 'invalid-request', message: 'Expected a JSON object body.' })
  }
  const sessionId = parseSessionId(body.sessionId)
  if (sessionId === undefined) {
    return json(400, { ok: false, error: 'invalid-session-id', message: 'Missing or invalid sessionId.' })
  }
  try {
    const result = await deleteSession(ctx, sessionId)
    return json(200, { ok: true, ...result })
  } catch (error) {
    if (error instanceof SessionDeleteError) {
      const status = error.code === 'session/not-found'
        ? 404
        : error.code === 'session/delete-partial' ? 500 : 409
      return json(status, { ok: false, error: error.code, message: error.message })
    }
    const message = error instanceof Error ? error.message : String(error)
    ctx.logger?.error?.(`[session-delete] failed for "${sessionId}": ${message}`)
    return json(500, { ok: false, error: 'session/delete-failed', message })
  }
}

/** Services this plugin cannot work without. */
export const inject = ['connection', 'sessionPersistence']

/**
 * Register the deletion route.
 * @param ctx - Host context carrying Connection and persistence.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTE,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: request => handle(ctx, request),
  }), 'session-delete: POST /api/session-delete')
}
