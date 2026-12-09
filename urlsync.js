'use strict'

/**
 * Public URL helpers.
 *
 * Two jobs:
 *  - keep one Discord message up to date instead of posting a new one on every
 *    restart (the message id is remembered in data/tunnel-message.json)
 *  - mirror the current quick-tunnel address into `url.txt`, both locally and
 *    in the configured GitHub repository (Contents API)
 *
 * The GitHub token is never stored in source. It is read from a local file
 * (data/github-token.txt by default), which `.gitignore` keeps out of the repo.
 */

const fs = require('fs')
const path = require('path')

const DEFAULT_TOKEN_FILE = path.join(__dirname, 'data', 'github-token.txt')
const DEFAULT_LOCAL_FILE = path.join(__dirname, 'url.txt')
const DEFAULT_MESSAGE_FILE = path.join(__dirname, 'data', 'tunnel-message.json')
const USER_AGENT = 'helix-afk-url-sync'

function readToken(config = {}) {
  if (config.URL_SYNC_TOKEN) return String(config.URL_SYNC_TOKEN).trim()
  const file = config.URL_SYNC_TOKEN_FILE || DEFAULT_TOKEN_FILE
  try {
    return fs.readFileSync(file, 'utf8').trim()
  } catch (_) {
    return ''
  }
}

function readTunnelMessage(config = {}) {
  const file = config.TUNNEL_MESSAGE_FILE || DEFAULT_MESSAGE_FILE
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!data || !data.messageId) return null
    return { channelId: String(data.channelId || ''), messageId: String(data.messageId) }
  } catch (_) {
    return null
  }
}

function saveTunnelMessage(config = {}, state = {}) {
  const file = config.TUNNEL_MESSAGE_FILE || DEFAULT_MESSAGE_FILE
  if (!state || !state.messageId) return false
  const payload = {
    channelId: String(state.channelId || ''),
    messageId: String(state.messageId),
    updatedAt: new Date().toISOString(),
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2))
    fs.renameSync(tmp, file)
    return true
  } catch (err) {
    console.error(`could not save the tunnel message id: ${err.message}`)
    return false
  }
}

function messageContent(url) {
  return (
    `Public URL: ${url}\n` +
    'This message is updated in place whenever the bot or the tunnel restarts.'
  )
}

function encodePath(filePath) {
  return String(filePath || 'url.txt')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/')
}

/**
 * Write the current URL to `url.txt` locally and in GitHub.
 *
 * @param {{url: string, config?: object, fetchImpl?: function, log?: object}} options
 * @returns {Promise<{ok: boolean, skipped?: boolean, unchanged?: boolean, reason?: string}>}
 */
async function syncPublicUrl(options = {}) {
  const { url, config = {}, fetchImpl = globalThis.fetch, log = console } = options
  const repo = config.URL_SYNC_REPO
  const localFile = config.URL_LOCAL_FILE || DEFAULT_LOCAL_FILE
  const remotePath = config.URL_SYNC_PATH || 'url.txt'
  const branch = config.URL_SYNC_BRANCH || ''
  const content = `${String(url || '').trim()}\n`

  if (config.URL_SYNC_ENABLED === false) return { ok: false, skipped: true, reason: 'disabled' }
  if (!url) return { ok: false, skipped: true, reason: 'no url' }
  if (!repo) return { ok: false, skipped: true, reason: 'no repo' }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, skipped: true, reason: 'fetch is not available' }
  }

  const token = readToken(config)
  if (!token) {
    log.error?.(`url.txt not updated: no GitHub token in ${config.URL_SYNC_TOKEN_FILE || DEFAULT_TOKEN_FILE}`)
    return { ok: false, skipped: true, reason: 'no token' }
  }

  // Always keep a local copy, even if GitHub is unreachable.
  try {
    fs.writeFileSync(localFile, content)
  } catch (err) {
    log.error?.(`could not write ${localFile}: ${err.message}`)
  }

  const api = `https://api.github.com/repos/${repo}/contents/${encodePath(remotePath)}`
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': '2022-11-28',
  }

  let sha = ''
  let current = null
  const readUrl = branch ? `${api}?ref=${encodeURIComponent(branch)}` : api
  const read = await fetchImpl(readUrl, { headers })
  if (read.status === 200) {
    const data = await read.json()
    sha = String(data.sha || '')
    current = Buffer.from(String(data.content || ''), 'base64').toString('utf8')
    if (data.encoding && data.encoding !== 'base64') current = String(data.content || '')
  } else if (read.status !== 404) {
    const body = await read.text()
    throw new Error(`GitHub read failed (${read.status}) ${body.slice(0, 160)}`)
  }

  if (current === content) return { ok: true, unchanged: true }

  const body = {
    message: 'Update public URL',
    content: Buffer.from(content, 'utf8').toString('base64'),
    ...(sha ? { sha } : {}),
    ...(branch ? { branch } : {}),
  }
  const write = await fetchImpl(api, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!write.ok) {
    const text = await write.text()
    throw new Error(`GitHub write failed (${write.status}) ${text.slice(0, 160)}`)
  }
  return { ok: true, unchanged: false }
}

module.exports = {
  readToken,
  readTunnelMessage,
  saveTunnelMessage,
  messageContent,
  syncPublicUrl,
  DEFAULT_TOKEN_FILE,
  DEFAULT_LOCAL_FILE,
  DEFAULT_MESSAGE_FILE,
}
