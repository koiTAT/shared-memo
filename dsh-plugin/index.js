/**
 * Host half of the Shared memo bundle.
 *
 * Registers five authenticated, same-origin routes on the existing DSH web
 * server:
 *   GET  /shared-memo/state[?document=<filename>]  -> kind-aware state + full file list
 *   POST /shared-memo/action                       -> memo add/update/complete or text save_text
 *   POST /shared-memo/documents                    -> create a new v3 memo (GET lists every file)
 *   POST /shared-memo/import-docx                  -> import a .docx as a new memo or Markdown text
 *
 * Every top-level non-hidden file in the configured folder is listed. Valid v3
 * `.txt` / `.md` files remain full memo documents; other `.txt` / `.md` files
 * are raw UTF-8 text; `.docx` files get read-only preview + import; everything
 * else gets a bounded read-only preview when text-like. Writes are planned on
 * the host against a fresh read of the selected file. No separate database or
 * background automation is created, and unloading this plugin removes all
 * routes.
 */
import { MemoError } from './lib/memo.js'
import {
  ACTION_ROUTE,
  DOCUMENTS_ROUTE,
  IMPORT_DOCX_ROUTE,
  STATE_ROUTE,
} from './lib/service.js'
import { createMemoWorkspace } from './lib/workspace.js'

export const name = 'shared-memo'
export const inject = ['webServer']

const MAX_BODY_BYTES = 64 * 1024
// Plain-text saves may carry up to an 8 MiB file as JSON (escapes included).
const MAX_ACTION_BODY_BYTES = 24 * 1024 * 1024

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.headersSent) {
    try {
      res.end()
    } catch {
      // The socket is already gone.
    }
    return
  }
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(body),
    ...extraHeaders,
  })
  res.end(body)
}

function readBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers?.['content-length'])
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume?.()
      reject(new MemoError('payload_too_large', '请求内容过大。', 413))
      return
    }
    const chunks = []
    let size = 0
    let settled = false
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > maxBytes) {
        settled = true
        reject(new MemoError('payload_too_large', '请求内容过大。', 413))
        req.resume?.()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', (error) => {
      if (settled) return
      settled = true
      reject(error)
    })
  })
}

function parseJsonBody(text) {
  try {
    return JSON.parse(text)
  } catch {
    throw new MemoError('invalid_json', '请求不是有效的 JSON。', 400)
  }
}

function requireJsonContentType(req, res) {
  const contentType = String(req.headers?.['content-type'] ?? '')
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    sendJson(res, 415, { ok: false, code: 'unsupported_media_type', message: '请求必须使用 application/json。' })
    return false
  }
  return true
}

function errorBody(error, fallbackPath) {
  if (error instanceof MemoError) {
    return {
      status: error.status,
      payload: {
        ok: false,
        code: error.code,
        message: error.message,
        ...error.details,
      },
    }
  }
  return {
    status: 500,
    payload: {
      ok: false,
      code: 'internal_error',
      message: '宿主处理请求时发生错误，请稍后重试。',
      path: fallbackPath,
    },
  }
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {{filePath?: string, folderPath?: string, defaultDocument?: string}} [config] -
 *   optional row config. `folderPath` selects the scanned folder; `filePath`
 *   overrides the platform default file and derives the folder from its
 *   dirname; `defaultDocument` chooses the initial/default document filename.
 */
export function apply(ctx, config) {
  const workspace = createMemoWorkspace(config)
  const fallbackPath = workspace.folderPath

  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: STATE_ROUTE,
      auth: 'required',
      handler: async (req, res) => {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, code: 'method_not_allowed', message: '只支持 GET。' }, { allow: 'GET' })
          return
        }
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const requested = url.searchParams.has('document') ? url.searchParams.get('document') : undefined
          const outcome = workspace.getState(requested)
          sendJson(res, 200, { ok: true, ...outcome })
        } catch (error) {
          if (!(error instanceof MemoError)) {
            ctx.logger?.warn?.(`shared-memo: state failed: ${error?.message ?? error}`)
          }
          const result = errorBody(error, fallbackPath)
          sendJson(res, result.status, result.payload)
        }
      },
    }),
    'shared-memo: state route',
  )

  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: ACTION_ROUTE,
      auth: 'required',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, code: 'method_not_allowed', message: '只支持 POST。' }, { allow: 'POST' })
          return
        }
        if (!requireJsonContentType(req, res)) return
        try {
          const text = await readBody(req, MAX_ACTION_BODY_BYTES)
          const action = parseJsonBody(text)
          const outcome = workspace.performAction(action)
          sendJson(res, 200, { ok: true, ...outcome })
        } catch (error) {
          if (!(error instanceof MemoError)) {
            ctx.logger?.warn?.(`shared-memo: action failed: ${error?.message ?? error}`)
          }
          const result = errorBody(error, fallbackPath)
          sendJson(res, result.status, result.payload)
        }
      },
    }),
    'shared-memo: action route',
  )

  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: DOCUMENTS_ROUTE,
      auth: 'required',
      handler: async (req, res) => {
        if (req.method === 'GET') {
          try {
            sendJson(res, 200, { ok: true, ...workspace.listDocuments() })
          } catch (error) {
            if (!(error instanceof MemoError)) {
              ctx.logger?.warn?.(`shared-memo: documents list failed: ${error?.message ?? error}`)
            }
            const result = errorBody(error, fallbackPath)
            sendJson(res, result.status, result.payload)
          }
          return
        }
        if (req.method !== 'POST') {
          sendJson(
            res,
            405,
            { ok: false, code: 'method_not_allowed', message: '只支持 GET 或 POST。' },
            { allow: 'GET, POST' },
          )
          return
        }
        if (!requireJsonContentType(req, res)) return
        try {
          const text = await readBody(req)
          const body = parseJsonBody(text)
          const created = workspace.createDocument(body)
          sendJson(res, 200, { ok: true, ...created })
        } catch (error) {
          if (!(error instanceof MemoError)) {
            ctx.logger?.warn?.(`shared-memo: document creation failed: ${error?.message ?? error}`)
          }
          const result = errorBody(error, fallbackPath)
          sendJson(res, result.status, result.payload)
        }
      },
    }),
    'shared-memo: documents route',
  )

  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: IMPORT_DOCX_ROUTE,
      auth: 'required',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, code: 'method_not_allowed', message: '只支持 POST。' }, { allow: 'POST' })
          return
        }
        if (!requireJsonContentType(req, res)) return
        try {
          const text = await readBody(req)
          const body = parseJsonBody(text)
          const outcome = workspace.importDocx(body)
          sendJson(res, 200, { ok: true, ...outcome })
        } catch (error) {
          if (!(error instanceof MemoError)) {
            ctx.logger?.warn?.(`shared-memo: docx import failed: ${error?.message ?? error}`)
          }
          const result = errorBody(error, fallbackPath)
          sendJson(res, result.status, result.payload)
        }
      },
    }),
    'shared-memo: import-docx route',
  )

  ctx.logger?.info?.(`shared-memo ready: ${workspace.folderPath}`)
}
