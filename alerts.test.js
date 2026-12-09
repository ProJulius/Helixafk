'use strict'

/** Discord webhook alerts: URL safety, payloads, delivery and dedupe. */

const { EventEmitter } = require('events')
const {
  normalizeWebhookUrl,
  buildAlert,
  buildTestAlert,
  sendWebhook,
  AlertManager,
} = require('./alerts')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const URL_OK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789'
const URL_APP = 'https://discordapp.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789'
const URL_CANARY = 'https://canary.discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789'

async function main() {
console.log('--- webhook urls ---')
{
  check('a normal discord webhook is accepted', normalizeWebhookUrl(URL_OK) === URL_OK)
  check('discordapp is accepted', normalizeWebhookUrl(URL_APP) === URL_APP)
  check('canary is accepted', normalizeWebhookUrl(URL_CANARY) === URL_CANARY)
  check('surrounding spaces are trimmed', normalizeWebhookUrl(`  ${URL_OK}  `) === URL_OK)
  check(
    'query strings are dropped',
    normalizeWebhookUrl(`${URL_OK}?wait=true`) === URL_OK
  )
  check('an empty value disables alerts', normalizeWebhookUrl('') === '')
  check('null disables alerts', normalizeWebhookUrl(null) === '')

  const rejects = (value, label) => {
    let threw = false
    try {
      normalizeWebhookUrl(value)
    } catch (_) {
      threw = true
    }
    check(label, threw, value)
  }
  rejects('http://discord.com/api/webhooks/123/abcdefghijklmnop', 'http is refused')
  rejects('https://example.com/api/webhooks/123/abcdefghijklmnop', 'a non-discord host is refused')
  rejects('https://discord.com.evil.test/api/webhooks/123/abcdefghijklmnop', 'look-alike hosts are refused')
  rejects('https://discord.com/channels/123/456', 'a normal discord page is refused')
  rejects('not a url', 'garbage is refused')
  rejects(`https://discord.com/api/webhooks/123/short`, 'a too-short token is refused')
}

console.log('\n--- payloads ---')
{
  const at = Date.UTC(2026, 10, 7, 12, 0, 0)
  const join = buildAlert({ event: 'join', name: 'Steve', host: 'donutsmp.net', at })
  const joinEmbed = join.embeds[0]
  check('join title names the account', joinEmbed.title === 'Steve joined the server', joinEmbed.title)
  check('join mentions the server', /donutsmp\.net/.test(joinEmbed.description), joinEmbed.description)
  check('join is green', joinEmbed.color === 0x57f287)
  check('the timestamp is iso', joinEmbed.timestamp === new Date(at).toISOString())
  check('the webhook has a name', join.username === 'Helix AFK')
  check('mentions are suppressed', join.allowed_mentions.parse.length === 0)

  const kick = buildAlert({
    event: 'kick',
    name: 'Steve',
    host: 'donutsmp.net',
    detail: 'Kicked for being AFK',
  })
  check('kick title says kicked', kick.embeds[0].title === 'Steve was kicked from the server')
  check('kick shows the reason', kick.embeds[0].description === 'Kicked for being AFK')
  check('kick is red', kick.embeds[0].color === 0xed4245)

  const leave = buildAlert({
    event: 'leave',
    name: 'Steve',
    host: 'donutsmp.net',
    detail: 'socket closed',
  })
  check('leave title says left', leave.embeds[0].title === 'Steve left the server')
  check(
    'leave shows the reason',
    /Disconnected from \*\*donutsmp\.net\*\*\./.test(leave.embeds[0].description) &&
      /socket closed/.test(leave.embeds[0].description)
  )

  const death = buildAlert({ event: 'death', name: 'Steve', host: 'donutsmp.net' })
  check('death has a fallback', /Died on \*\*donutsmp\.net\*\*\./.test(death.embeds[0].description))

  const died = buildAlert({
    event: 'death',
    name: 'Steve',
    host: 'donutsmp.net',
    detail: 'Steve was slain by Zombie',
  })
  check('death shows the server message', died.embeds[0].description === 'Steve was slain by Zombie')

  const messy = buildAlert({
    event: 'join',
    name: '  Steve \n the second ',
    host: ' donutsmp.net ',
  })
  check('names are cleaned', messy.embeds[0].title === 'Steve the second joined the server')
  check('hosts are cleaned', /donutsmp\.net/.test(messy.embeds[0].description))

  const huge = buildAlert({
    event: 'kick',
    name: 'Steve',
    host: 'donutsmp.net',
    detail: 'x'.repeat(5000),
  })
  check('long reasons are clamped', huge.embeds[0].description.length <= 4096)

  const test = buildTestAlert(at)
  check('the test embed is labelled', test.embeds[0].title === 'Test alert')
  check('the test embed explains itself', /webhook is working/.test(test.embeds[0].description))
}

console.log('\n--- delivery ---')
{
  const calls = []
  const okFetch = async (url, init) => {
    calls.push({ url, init })
    return { status: 204, headers: { get: () => null } }
  }
  const payload = buildAlert({ event: 'join', name: 'Steve', host: 'donutsmp.net' })

  const sent = await sendWebhook(URL_OK, payload, { fetch: okFetch, timeoutMs: 1000 })
  check('a 204 is a success', sent.ok === true && sent.status === 204, JSON.stringify(sent))
  check('the url is used exactly', calls[0].url === URL_OK)
  check('it posts json', calls[0].init.method === 'POST' && calls[0].init.headers['Content-Type'] === 'application/json')
  check('the payload is serialised', JSON.parse(calls[0].init.body).embeds[0].title === 'Steve joined the server')

  let failedCalls = 0
  const failing = async () => {
    failedCalls += 1
    return { status: 400, headers: { get: () => null } }
  }
  const failed = await sendWebhook(URL_OK, payload, { fetch: failing, timeoutMs: 1000 })
  check('a 400 is a failure', failed.ok === false && failed.status === 400)
  check('a 400 is not retried', failedCalls === 1)

  let limitedCalls = 0
  const limited = async () => {
    limitedCalls += 1
    if (limitedCalls === 1) {
      return {
        status: 429,
        headers: { get: () => null },
        json: async () => ({ retry_after: 0 }),
      }
    }
    return { status: 204, headers: { get: () => null } }
  }
  const retried = await sendWebhook(URL_OK, payload, { fetch: limited, timeoutMs: 1000 })
  check('a 429 is retried once', retried.ok === true && limitedCalls === 2, JSON.stringify(retried))

  const broken = async () => {
    throw new Error('getaddrinfo ENOTFOUND discord.com')
  }
  const down = await sendWebhook(URL_OK, payload, { fetch: broken, timeoutMs: 1000 })
  check('network errors are returned', down.ok === false && /ENOTFOUND/.test(down.error))

  let unreachableCalls = 0
  const unreachable = async () => {
    unreachableCalls += 1
    return { status: 204, headers: { get: () => null } }
  }
  const unsafe = await sendWebhook('https://example.com/api/webhooks/123/abcdefghijklmnop', payload, {
    fetch: unreachable,
  })
  check('an unsafe url is never fetched', unsafe.ok === false && unreachableCalls === 0)

  const empty = await sendWebhook('', payload, { fetch: unreachable })
  check('an empty webhook is refused', empty.ok === false && unreachableCalls === 0)
}

console.log('\n--- manager ---')
{
  function setup(settings, accounts = {}) {
    const sent = []
    const slots = new EventEmitter()
    const store = {
      settings: (id) => settings[id] || null,
      account: (id, key) => accounts[`${id}:${key}`] || null,
      accountSettings: (id, key) => {
        const account = accounts[`${id}:${key}`]
        return { ...(settings[id] || {}), ...((account && account.server) || {}) }
      },
    }
    let clock = 1_000_000
    const manager = new AlertManager({
      store,
      slots,
      config: {
        ALERTS_ENABLED: true,
        ALERT_DEDUPE_MS: 60_000,
        ALERT_KICK_DEDUPE_MS: 600_000,
        ALERT_DEATH_DEDUPE_MS: 10_000,
      },
      now: () => clock,
      log: () => {},
      sender: async (url, body) => {
        sent.push({ url, body })
        return { ok: true, status: 204 }
      },
    })
    manager.start()
    return {
      manager,
      slots,
      sent,
      advance: (ms) => {
        clock += ms
      },
    }
  }

  const user = '42'
  const key = 'user-42'
  const base = {
    host: 'donutsmp.net',
    port: 25565,
    version: 'auto',
    balanceCommand: '/bal',
    webhookUrl: URL_OK,
    alerts: { join: true, leave: true, kick: true, death: true },
  }
  const accounts = { [`${user}:${key}`]: { authKey: key, username: 'Steve', label: 'Main' } }

  {
    const { manager, slots, sent, advance } = setup({ [user]: base }, accounts)

    await manager.handle('join', { userId: user, authKey: key, username: 'Steve' })
    check('a join is sent', sent.length === 1)
    check('the label names the alert', sent[0].body.embeds[0].title === 'Main joined the server')
    check('the account server is used', /donutsmp\.net/.test(sent[0].body.embeds[0].description))
    check('the customer webhook is used', sent[0].url === URL_OK)

    await manager.handle('join', { userId: user, authKey: key, username: 'Steve' })
    check('a quick reconnect is deduped', sent.length === 1)

    advance(60_001)
    await manager.handle('join', { userId: user, authKey: key, username: 'Steve' })
    check('a later join is sent again', sent.length === 2)

    await manager.handle('kick', { userId: user, authKey: key, reason: 'Kicked for being AFK' })
    check('a kick is sent', sent.length === 3)
    await manager.handle('kick', { userId: user, authKey: key, reason: 'Kicked for being AFK' })
    check('the same kick is deduped', sent.length === 3)
    await manager.handle('kick', { userId: user, authKey: key, reason: 'Different reason' })
    check('a different kick reason is sent', sent.length === 4)

    await manager.handle('death', { userId: user, authKey: key, message: 'Steve was slain by Zombie' })
    check('a death is sent', sent.length === 5)
    await manager.handle('death', { userId: user, authKey: key, message: 'Steve was slain by Zombie' })
    check('a quick double death is deduped', sent.length === 5)
    advance(10_001)
    await manager.handle('death', { userId: user, authKey: key, message: 'Steve fell' })
    check('a later death is sent', sent.length === 6)

    manager.stop()
    advance(120_000)
    slots.emit('online', { userId: user, authKey: key, username: 'Steve' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    check('stopping removes the listeners', sent.length === 6)
  }

  {
    const off = { ...base, alerts: { join: false, leave: true, kick: true, death: true } }
    const { manager, sent } = setup({ [user]: off }, accounts)
    await manager.handle('join', { userId: user, authKey: key })
    check('a disabled event is skipped', sent.length === 0)
    await manager.handle('leave', { userId: user, authKey: key, reason: 'socket closed' })
    check('other events still send', sent.length === 1)
  }

  {
    const noHook = { ...base, webhookUrl: '' }
    const { manager, sent } = setup({ [user]: noHook }, accounts)
    const result = await manager.handle('join', { userId: user, authKey: key })
    check('no webhook means no send', sent.length === 0 && result.ok === false)
  }

  {
    const { manager } = setup({}, accounts)
    const result = await manager.handle('join', { userId: user, authKey: key })
    check('an unknown user is skipped', result.ok === false)
  }

  {
    const sent = []
    const slots = new EventEmitter()
    const manager = new AlertManager({
      store: {
        settings: () => ({ ...base }),
        account: () => ({ authKey: key, username: 'Steve' }),
        accountSettings: () => ({ host: 'donutsmp.net' }),
      },
      slots,
      config: { ALERTS_ENABLED: true },
      now: () => 5_000_000,
      log: () => {},
      sender: async () => {
        throw new Error('webhook exploded')
      },
    })
    manager.start()
    const result = await manager.handle('join', { userId: user, authKey: key })
    check('a sender exception is caught', result.ok === false && /exploded/.test(result.error))

    const disabled = new AlertManager({
      store: { settings: () => ({ ...base }) },
      slots,
      config: { ALERTS_ENABLED: false },
      log: () => {},
      sender: async () => {
        throw new Error('should not run')
      },
    })
    disabled.start()
    const skipped = await disabled.handle('join', { userId: user, authKey: key })
    check('the master switch is honoured', skipped.ok === false && skipped.skipped === 'disabled')
  }
}

}

main()
  .then(() => {
    console.log(`\n${pass} passed, ${fail} failed`)
    process.exitCode = fail ? 1 : 0
  })
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
