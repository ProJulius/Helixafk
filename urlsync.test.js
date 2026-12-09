'use strict'

/** url.txt sync + the single editable Discord url message state. */

const fs = require('fs')
const os = require('os')
const path = require('path')

const {
  syncPublicUrl,
  readTunnelMessage,
  saveTunnelMessage,
  messageContent,
  readToken,
} = require('./urlsync')

let pass = 0
let fail = 0
const check = (name, got, expected) => {
  const ok = got === expected
  if (ok) pass++
  else fail++
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`}`
  )
}

function reply(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  }
}

const URL_ONE = 'https://one-two-three.trycloudflare.com'

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-urlsync-'))
  const tokenFile = path.join(dir, 'github-token.txt')
  const localFile = path.join(dir, 'url.txt')
  const stateFile = path.join(dir, 'tunnel-message.json')
  fs.writeFileSync(tokenFile, 'test-token\n')

  const baseConfig = {
    URL_SYNC_REPO: 'cosmofn/helixafk',
    URL_SYNC_PATH: 'url.txt',
    URL_SYNC_BRANCH: '',
    URL_SYNC_TOKEN: '',
    URL_SYNC_TOKEN_FILE: tokenFile,
    URL_LOCAL_FILE: localFile,
    TUNNEL_MESSAGE_FILE: stateFile,
  }
  const silent = { error() {}, log() {} }

  console.log('--- token + message state ---')
  check('the token is read from its local file', readToken(baseConfig), 'test-token')
  check('an unknown message state is null', readTunnelMessage(baseConfig), null)
  saveTunnelMessage(baseConfig, { channelId: '123', messageId: '456' })
  check('the message id round-trips', readTunnelMessage(baseConfig)?.messageId, '456')
  check('the message state keeps its channel', readTunnelMessage(baseConfig)?.channelId, '123')
  check(
    'the editable message names the url',
    messageContent(URL_ONE).includes(URL_ONE) && /updated in place/.test(messageContent(URL_ONE)),
    true
  )

  console.log('\n--- creating url.txt on GitHub ---')
  {
    const calls = []
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url, init })
      if (!init.method) return reply(404, { message: 'This repository is empty.' })
      return reply(201, { content: { sha: 'created' } })
    }
    const result = await syncPublicUrl({
      url: URL_ONE,
      config: baseConfig,
      fetchImpl,
      log: silent,
    })
    check('the first sync creates url.txt', result.ok === true && result.unchanged === false, true)
    check('the sync writes the local url.txt too', fs.readFileSync(localFile, 'utf8'), `${URL_ONE}\n`)
    check('the sync does one read and one write', calls.filter((call) => call.init.method).length, 1)
    const put = JSON.parse(calls.find((call) => call.init.method).init.body)
    check('the new file has no sha', put.sha === undefined, true)
    check('the commit message is stable', put.message, 'Update public URL')
    check('the file body is the url plus a newline', Buffer.from(put.content, 'base64').toString('utf8'), `${URL_ONE}\n`)
    check('the write is sent as JSON', calls.find((call) => call.init.method).init.headers['Content-Type'], 'application/json')
  }

  console.log('\n--- updating an existing url.txt ---')
  {
    const old = 'https://old-url.trycloudflare.com\n'
    const calls = []
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url, init })
      if (!init.method) {
        return reply(200, {
          sha: 'abc123',
          encoding: 'base64',
          content: Buffer.from(old, 'utf8').toString('base64'),
        })
      }
      return reply(200, { content: { sha: 'def456' } })
    }
    const result = await syncPublicUrl({ url: URL_ONE, config: baseConfig, fetchImpl, log: silent })
    check('an existing file is updated', result.ok === true && result.unchanged === false, true)
    const put = JSON.parse(calls.find((call) => call.init.method).init.body)
    check('the update carries the old sha', put.sha, 'abc123')
    check('no branch is sent for the default branch', put.branch === undefined, true)
  }

  console.log('\n--- unchanged + branch ---')
  {
    const calls = []
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url, init })
      return reply(200, {
        sha: 'abc123',
        encoding: 'base64',
        content: Buffer.from(`${URL_ONE}\n`, 'utf8').toString('base64'),
      })
    }
    const result = await syncPublicUrl({ url: URL_ONE, config: baseConfig, fetchImpl, log: silent })
    check('the same url is not committed again', result.ok === true && result.unchanged === true, true)
    check('an unchanged sync only reads', calls.length, 1)
  }
  {
    const calls = []
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url, init })
      if (!init.method) return reply(404, {})
      return reply(201, {})
    }
    const config = { ...baseConfig, URL_SYNC_BRANCH: 'staging' }
    await syncPublicUrl({ url: URL_ONE, config, fetchImpl, log: silent })
    check('the branch is used when reading', calls[0].url.endsWith('?ref=staging'), true)
    const put = JSON.parse(calls.find((call) => call.init.method).init.body)
    check('the branch is used when writing', put.branch, 'staging')
  }

  console.log('\n--- offline + disabled ---')
  {
    const config = { ...baseConfig, URL_SYNC_TOKEN_FILE: path.join(dir, 'missing.txt') }
    let called = false
    const result = await syncPublicUrl({
      url: URL_ONE,
      config,
      fetchImpl: async () => {
        called = true
        return reply(500, {})
      },
      log: silent,
    })
    check('without a token the sync is skipped', result.skipped === true, true)
    check('without a token nothing is requested', called, false)
  }
  {
    let called = false
    const result = await syncPublicUrl({
      url: URL_ONE,
      config: { ...baseConfig, URL_SYNC_ENABLED: false },
      fetchImpl: async () => {
        called = true
        return reply(500, {})
      },
      log: silent,
    })
    check('sync can be disabled', result.skipped === true && called === false, true)
  }

  fs.rmSync(dir, { recursive: true, force: true })
  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
