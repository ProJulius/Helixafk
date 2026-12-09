'use strict'

/**
 * A 24/7 slot must survive malformed packets without flooding the log.
 *
 * mineflayer installs `bot.on('error', console.log)` by default, so a single
 * PartialReadError prints a ten line stack. On the orange pi that filled the
 * disk. The slot has to pass `logErrors: false` / `hideErrors: true` and keep
 * its own one-line handler.
 */

const { EventEmitter } = require('events')
const net = require('net')
const { MinecraftSession, PREMIUM_AUTH_KICK } = require('./mc')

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

const tick = () => new Promise((resolve) => setImmediate(resolve))

/** A tiny SOCKS5 server that accepts one CONNECT and reports success/rejection. */
function startFakeSocks(reply = 0) {
  const server = net.createServer((socket) => {
    let stage = 'greeting'
    let buffer = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk])

      if (stage === 'greeting') {
        if (buffer.length < 3) return
        buffer = buffer.subarray(3)
        stage = 'request'
        socket.write(Buffer.from([5, 0]))
      }

      if (stage === 'request') {
        if (buffer.length < 4) return
        const atyp = buffer[3]
        let total
        if (atyp === 1) total = 10
        else if (atyp === 4) total = 22
        else if (atyp === 3) total = 4 + 1 + buffer[4] + 2
        else return socket.destroy()
        if (buffer.length < total) return
        buffer = buffer.subarray(total)

        if (reply !== 0) {
          socket.end(Buffer.from([5, reply, 0, 1, 0, 0, 0, 0, 0, 0]))
          return
        }
        stage = 'open'
        socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0x1f, 0x90]))
      }
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
  })
}

class FakeBot extends EventEmitter {
  constructor() {
    super()
    this.username = 'TestPlayer'
    this._client = new EventEmitter()
    this.entity = null
    this._end = null
  }
}

function makeSession(createBot) {
  const account = {
    username: 'TestPlayer',
    authKey: 'user-1-1',
    stats: {},
  }
  const store = {
    account: () => account,
    accountSettings: () => ({ host: 'example.org', port: 25565, version: '1.21.11' }),
    settings: () => ({ host: 'example.org', port: 25565, version: '1.21.11' }),
    updateAccountStats: () => {},
    setAccountAutostart: () => {},
    addStat: () => {},
    recordKick: () => {},
    recordBalance: () => {},
    addAccount: () => {},
  }
  return new MinecraftSession({
    userId: '1',
    authKey: 'user-1-1',
    store,
    config: {
      CONNECT_TIMEOUT: 60_000,
      MC_HOST: 'example.org',
      MC_PORT: 25565,
      MC_VIEW_DISTANCE: 2,
      MC_LOAD_WORLD: false,
      RECONNECT_DELAY: 6000,
      RECONNECT_MAX_DELAY: 60_000,
      AUTH_RETRY_DELAY: 60_000,
      RECONNECT_SESSION_LOCK_DELAY: 10_000,
      RECONNECT_RATE_LIMIT_DELAY: 30_000,
      RECONNECT_RATE_LIMIT_JITTER_MS: 0,
      RECONNECT_STAGGER_MS: 0,
    },
    createBot,
    authModule: {
      authenticate: async () => ({ username: 'TestPlayer', uuid: 'uuid', accessToken: 'token' }),
    },
  })
}

async function run() {
  console.log('--- mineflayer log flooding is disabled ---')
  {
    let options = null
    let fake = null
    const session = makeSession((opts) => {
      options = opts
      fake = new FakeBot()
      // the real blocks plugin listens for these
      fake._client.on('map_chunk', () => {})
      fake._client.on('block_change', () => {})
      return fake
    })
    session.start()
    check('createBot received options', !!options, true)
    check("mineflayer's own console.log is off", options.logErrors, false)
    check('protodef stack logging is off', options.hideErrors, true)
    check('only 2 chunks are requested', options.viewDistance, 2)
    check('physics is disabled from the first tick', options.physicsEnabled, false)
    check('chunk packets use the cheap decoder', !!options.customPackets, true)
    if (options.customPackets) {
      const protocol = options.customPackets['1.21'].play.toClient
      const packetType = protocol.types.packet
      const mapper = packetType[1][0].type[1].mappings
      const id = Number(Object.keys(mapper).find((key) => mapper[key] === 'map_chunk'))
      const expectedPackets = Object.keys(
        require('minecraft-data')('1.21.11').protocol.play.toClient.types.packet[1][1].type[1].fields
      ).length
      check('the 1.21 override uses the 1.21.11 packet table', Object.keys(mapper).length, expectedPackets)
      const parser = require('minecraft-protocol/src/transforms/serializer').createDeserializer({
        state: 'play',
        version: '1.21.11',
        customPackets: options.customPackets,
      })
      const buffer = Buffer.alloc(9 + 40)
      buffer.writeUInt8(id, 0)
      buffer.writeInt32BE(123, 1)
      buffer.writeInt32BE(-456, 5)
      Buffer.from('payload that must never be decoded').copy(buffer, 9)
      const parsed = parser.parsePacketBuffer(buffer)
      check('the chunk decoder stops after x/z', parsed.metadata.size, 9)
      check('the chunk coordinates still arrive', parsed.data.params.x + ',' + parsed.data.params.z, '123,-456')
      check('a 26.1 server also gets the cheap decoder', !!options.customPackets['26.1'], true)
      const ChatMessage = require('prismarine-chat')(require('minecraft-data')('1.21.11'))
      check('an empty system chat is an empty message, not a crash', ChatMessage.fromNotch(undefined).toString(), '')
    }
    // mineflayer injects plugins asynchronously on this event
    fake.emit('inject_allowed')
    check('world packets are no longer parsed', fake._client.listenerCount('map_chunk'), 0)
    check(
      'only the cheap block-break listener is kept',
      fake._client.listenerCount('block_change'),
      1
    )
    check('physics is off', fake.physicsEnabled, false)
    session.dispose()
  }

  console.log('\n--- a bad packet is still reported, once ---')
  {
    let bot = null
    const lines = []
    const session = makeSession(() => {
      bot = new FakeBot()
      return bot
    })
    session.on('log', (line) => lines.push(line))
    session.start()

    const error = new Error('Read error for undefined : undefined')
    error.name = 'PartialReadError'
    bot.emit('error', error)
    await tick()

    const matching = lines.filter((line) => line === 'error: Read error for undefined : undefined')
    check('the error is logged exactly once', matching.length, 1)
    check('no stack trace is logged', lines.some((line) => /^\s+at /.test(line)), false)
    session.dispose()
  }

  console.log('\n--- a socket error during teardown cannot crash the process ---')
  {
    let bot = null
    const session = makeSession(() => {
      bot = new FakeBot()
      // the real loader forwards client 'error' events to the bot
      bot._client.on('error', (err) => bot.emit('error', err))
      return bot
    })
    session.start()
    session.stop() // removes the session listeners and tears the client down

    let threw = false
    try {
      // this is the exact EPIPE shape that killed the process at 3 am: the
      // socket errors after every bot listener was removed
      bot._client.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
      bot.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
    } catch (_) {
      threw = true
    }
    check('a late socket error is absorbed after teardown', threw, false)
    session.dispose()
  }

  console.log('\n--- death messages ---')
  {
    let bot = null
    const deaths = []
    const session = makeSession(() => {
      bot = new FakeBot()
      return bot
    })
    session.on('death', (message) => deaths.push(message))
    session.start()
    bot.emit('spawn')

    bot.emit('messagestr', 'AnotherPlayer was slain by Zombie', 'chat')
    bot.emit('death')
    check('another player death is ignored', deaths[0], 'Died on the server.')

    bot.emit('messagestr', 'TestPlayer was slain by Zombie', 'chat')
    bot.emit('death')
    check('the death broadcast is used', deaths[1], 'TestPlayer was slain by Zombie')

    bot.emit('death')
    check('a later death falls back', deaths[2], 'Died on the server.')
    session.dispose()
  }

  console.log('\n--- custom macro signals are forwarded cheaply ---')
  {
    let bot = null
    const seen = []
    const session = makeSession(() => {
      bot = new FakeBot()
      bot.entity = { position: { x: 0, y: 64, z: 0 } }
      bot.blockAt = () => ({ name: 'diamond_ore' })
      return bot
    })
    for (const name of [
      'health',
      'respawn',
      'world',
      'teleport',
      'window',
      'player',
      'entity',
      'blockBroken',
      'sound',
    ]) {
      session.on(name, (payload) => seen.push([name, payload]))
    }
    session.start()
    bot.game = { dimension: 'minecraft:overworld' }
    bot.emit('inject_allowed')
    bot.emit('spawn')
    bot.game.dimension = 'minecraft:the_nether'
    bot.emit('spawn')

    bot.health = 15
    bot.food = 18
    bot.emit('health')
    bot.emit('forcedMove')
    bot.emit('windowOpen', { type: 'minecraft:generic_9x3', title: 'Shop' })
    bot._client.emit('open_sign_editor')
    bot.emit('playerJoined', { username: 'Steve' })
    bot.emit('playerLeft', { username: 'Steve' })
    bot.emit('entitySpawn', { type: 'mob', name: 'zombie' })
    bot.emit('entityGone', { type: 'object', name: 'item' })
    bot._client.emit('block_change', { location: { x: 1, y: 64, z: 0 }, type: 0 })
    bot._client.emit('block_change', { location: { x: 1, y: 64, z: 0 }, type: 5 })
    bot.emit('soundEffectHeard', 'block.anvil.land')
    bot.emit('soundEffectHeard', 'block.anvil.land')

    const find = (name) => seen.filter((entry) => entry[0] === name)
    check('a health packet is forwarded', find('health')[0]?.[1]?.health, 15)
    check('a world change is forwarded', find('world')[0]?.[1]?.name, 'minecraft:the_nether')
    check('a respawn is forwarded', find('respawn').length, 1)
    check('a teleport is forwarded', find('teleport')[0]?.[1]?.y, 64)
    check('a normal window is forwarded', find('window')[0]?.[1]?.kind, 'window')
    check('a sign window is forwarded', find('window')[1]?.[1]?.kind, 'sign')
    check('a player join is forwarded', find('player')[0]?.[1]?.joined, true)
    check('a player leave is forwarded', find('player')[1]?.[1]?.joined, false)
    check('a mob spawn is forwarded', find('entity')[0]?.[1]?.kind, 'mob')
    check('an item despawn is forwarded', find('entity')[1]?.[1]?.kind, 'item')
    check('a nearby block break is forwarded', find('blockBroken')[0]?.[1]?.name, 'diamond_ore')
    check('a block placement is ignored', find('blockBroken').length, 1)
    check('noisy sounds are throttled', find('sound').length, 1)
    session.dispose()
  }

  console.log('\n--- the per-account proxy opens the socket through SOCKS5 ---')
  {
    let options = null
    const session = makeSession((opts) => {
      options = opts
      return new FakeBot()
    })
    session.proxy = { host: '127.0.0.1', port: 1080, egress: 0 }
    session.start()
    check('a proxied session gets a custom connector', typeof options.connect, 'function')
    session.dispose()
  }

  console.log('\n--- a proxied socket is handed to minecraft-protocol ---')
  {
    const { server, port } = await startFakeSocks()
    const session = makeSession(() => new FakeBot())
    session._resolveTarget = async () => ({ host: '127.0.0.1', port: 25565 })

    const client = new EventEmitter()
    client.setSocket = (socket) => {
      client.socket = socket
    }
    client.end = () => {
      client.ended = true
    }

    const connected = new Promise((resolve) => client.once('connect', resolve))
    session._connectThroughProxy(client, '127.0.0.1', 25565, { host: '127.0.0.1', port })
    await connected

    check('the SOCKS5 socket is handed to the client', client.socket instanceof net.Socket, true)
    check('the client is told it connected', client.socket !== undefined, true)
    client.socket.destroy()
    server.close()
    session.dispose()
  }

  console.log('\n--- a refused proxy connection is reported, not thrown ---')
  {
    const { server, port } = await startFakeSocks(5)
    const session = makeSession(() => new FakeBot())
    session._resolveTarget = async () => ({ host: '127.0.0.1', port: 25565 })
    const lines = []
    session.on('log', (line) => lines.push(line))

    const client = new EventEmitter()
    client.setSocket = () => {}
    client.end = () => {
      client.ended = true
    }

    const finished = new Promise((resolve) => {
      client.once('error', () => resolve('error'))
      client.once('end', () => resolve('end'))
      const originalEnd = client.end
      client.end = () => {
        originalEnd()
        resolve('end')
      }
    })
    session._connectThroughProxy(client, '127.0.0.1', 25565, { host: '127.0.0.1', port })
    await finished

    check(
      'the failure is logged once',
      lines.filter((line) => /proxy connection failed/.test(line)).length === 1,
      true
    )
    check('the refusal reason is readable', /connection refused/i.test(lines.join('\n')), true)
    server.close()
    session.dispose()
  }

  console.log('\n--- a premium-auth kick routes the mojang join through the proxy ---')
  {
    const https = require('https')
    check(
      'the bungeecord offline_mode_player kick is recognised',
      PREMIUM_AUTH_KICK.test(
        'You are not logged into your Minecraft account. If you are logged into your Minecraft account, try restarting your Minecraft client.'
      ),
      true
    )
    check(
      'a duplicate-login kick is not a premium-auth failure',
      PREMIUM_AUTH_KICK.test('You are already online!'),
      false
    )
    check(
      'a translated offline_mode_player kick is recognised',
      PREMIUM_AUTH_KICK.test('Du bist nicht in deinem Minecraft-Konto angemeldet.'),
      true
    )
    check(
      'a proxy/ip mismatch kick is recognised',
      PREMIUM_AUTH_KICK.test('You have joined from a different IP address than the one you logged in with.'),
      true
    )

    const options = []
    const bots = []
    const session = makeSession((opts) => {
      options.push(opts)
      const bot = new FakeBot()
      bots.push(bot)
      return bot
    })
    session.proxy = { host: '127.0.0.1', port: 1081, egress: 1 }
    session.start()
    check('the first proxied attempt joins directly', options[0].agent, undefined)

    bots[0].emit('kicked', {
      toString: () =>
        'You are not logged into your Minecraft account. If you are logged into your Minecraft account, try restarting your Minecraft client.',
    })
    check('the proxy-join retry is armed', session.authViaProxy, true)
    check('the retry only happens once', session.authViaProxyTried, true)

    // skip the reconnect wait and open the next attempt now
    if (session.reconnectTimer) clearTimeout(session.reconnectTimer)
    session.reconnectTimer = null
    session._connect()
    check('a second attempt is made', options.length, 2)
    check('the join now uses the same proxy', options[1].agent instanceof https.Agent, true)
    check('the game socket still uses the proxy', typeof options[1].connect, 'function')
    session.dispose()
  }

  console.log('\n--- non-premium kicks and direct sessions keep the old route ---')
  {
    const proxied = makeSession(() => new FakeBot())
    proxied.proxy = { host: '127.0.0.1', port: 1081, egress: 1 }
    proxied.start()
    proxied._notePremiumAuthKick('You are already online!')
    check('a duplicate-login kick does not flip the auth route', proxied.authViaProxy, false)
    proxied.dispose()

    const direct = makeSession(() => new FakeBot())
    direct.start()
    direct._notePremiumAuthKick('You are not logged into your Minecraft account.')
    check('a direct account never flips its auth route', direct.authViaProxy, false)
    direct.dispose()

    // A custom locale or plugin prefix must not defeat the one-shot retry.
    const unknownLogin = makeSession(() => new FakeBot())
    unknownLogin.proxy = { host: '127.0.0.1', port: 1081, egress: 1 }
    unknownLogin.start()
    unknownLogin._notePremiumAuthKick('Server: login denied by the network owner')
    check('an unknown login kick still arms one proxied retry', unknownLogin.authViaProxy, true)
    unknownLogin._notePremiumAuthKick('Server: login denied by the network owner')
    check('the unknown kick only retries once', unknownLogin.authViaProxyTried, true)
    unknownLogin.dispose()

    // Once a session has spawned, a later kick must not change its auth route.
    const spawned = makeSession(() => new FakeBot())
    spawned.proxy = { host: '127.0.0.1', port: 1081, egress: 1 }
    spawned.start()
    spawned.hasSpawned = true
    spawned._notePremiumAuthKick('Kicked for spamming')
    check('a post-spawn kick keeps the direct join', spawned.authViaProxy, false)
    spawned.dispose()
  }

  console.log('\n--- a proxied exit that never answers asks for a repair ---')
  {
    const proxied = makeSession(() => new FakeBot())
    proxied.proxy = { host: '127.0.0.1', port: 1089, egress: 9 }
    proxied.start()
    const asked = []
    proxied.on('proxyTrouble', (info) => asked.push(info))

    proxied._scheduleReconnect('connect timeout')
    check('one timeout is not enough', asked.length, 0)
    if (proxied.reconnectTimer) {
      clearTimeout(proxied.reconnectTimer)
      proxied.reconnectTimer = null
    }
    proxied._scheduleReconnect('connect timeout')
    check('the second timeout asks for a repair', asked.length, 1)
    check('the report names the exit', asked[0] && asked[0].egress, 9)
    proxied._scheduleReconnect('connect timeout')
    check('the request is sent once per streak', asked.length, 1)
    if (proxied.reconnectTimer) {
      clearTimeout(proxied.reconnectTimer)
      proxied.reconnectTimer = null
    }
    proxied.dispose()

    const direct = makeSession(() => new FakeBot())
    direct.start()
    let directAsked = 0
    direct.on('proxyTrouble', () => {
      directAsked += 1
    })
    direct._scheduleReconnect('connect timeout')
    if (direct.reconnectTimer) {
      clearTimeout(direct.reconnectTimer)
      direct.reconnectTimer = null
    }
    direct._scheduleReconnect('connect timeout')
    check('a direct account never asks for a proxy repair', directAsked, 0)
    direct.dispose()

    const afterOnline = makeSession(() => new FakeBot())
    afterOnline.proxy = { host: '127.0.0.1', port: 1089, egress: 9 }
    afterOnline.start()
    afterOnline.hasSpawned = true
    let onlineAsked = 0
    afterOnline.on('proxyTrouble', () => {
      onlineAsked += 1
    })
    afterOnline._scheduleReconnect('socketClosed')
    check('a normal disconnect is not a proxy failure', onlineAsked, 0)
    if (afterOnline.reconnectTimer) {
      clearTimeout(afterOnline.reconnectTimer)
      afterOnline.reconnectTimer = null
    }
    afterOnline.dispose()
  }

  console.log('\n--- a slot with no saved sign-in asks for a link instead of hanging ---')
  {
    let authCalls = 0
    const session = makeSession(() => new FakeBot())
    session.authModule = {
      hasCache: () => false,
      authenticate: async () => {
        authCalls += 1
        return { username: 'TestPlayer', uuid: 'uuid', accessToken: 'token' }
      },
    }
    let failure = null
    try {
      await session.auth()
    } catch (err) {
      failure = err
    }
    check('a missing sign-in fails at once', !!failure, true)
    check('no device code is started', authCalls, 0)
    check(
      'the reason tells the user to link again',
      /link this account again/.test(String(failure && failure.message)),
      true
    )
    check('the failure is marked', failure && failure.code, 'NO_AUTH_CACHE')
    session.dispose()

    // A watched sign-in (a link job or /auth) still runs: the code has a place
    // to go.
    let shown = 0
    let ran = 0
    const linking = makeSession(() => new FakeBot())
    linking.authModule = {
      hasCache: () => false,
      authenticate: async () => {
        ran += 1
        return { username: 'TestPlayer', uuid: 'uuid', accessToken: 'token' }
      },
    }
    linking.onCode(() => {
      shown += 1
    })
    await linking.auth()
    check('a watched sign-in still authenticates', ran, 1)
    check('a watched sign-in needs no cached tokens', shown, 0)
    linking.dispose()

    // A saved sign-in is unaffected.
    let cached = 0
    const warm = makeSession(() => new FakeBot())
    warm.authModule = {
      hasCache: () => true,
      authenticate: async () => {
        cached += 1
        return { username: 'TestPlayer', uuid: 'uuid', accessToken: 'token' }
      },
    }
    await warm.auth()
    check('a saved sign-in still authenticates', cached, 1)
    warm.dispose()
  }

  console.log('\n--- a kick storm backs off instead of logging in every few seconds ---')
  {
    // The live log had 5,201 connect attempts for one slot: every spawn reset
    // the backoff, so a kick 3 s after each spawn retried every 6 s for hours.
    const storm = makeSession(() => new FakeBot())
    storm.config.RECONNECT_DELAY = 6000
    storm.config.RECONNECT_MAX_DELAY = 60_000
    const delays = []
    storm._armReconnect = (ms) => {
      delays.push(ms)
    }
    storm.start()

    storm.lastSpawnAt = Date.now() - 3_000
    storm.failures = 3
    storm.bot.emit('spawn')
    check('a session kicked right after spawning keeps the backoff', storm.failures, 3)

    const stable = makeSession(() => new FakeBot())
    stable._armReconnect = () => {}
    stable.start()
    stable.lastSpawnAt = Date.now() - 120_000
    stable.failures = 3
    stable.bot.emit('spawn')
    check('a session that stayed up clears the backoff', stable.failures, 0)
    stable.dispose()

    storm.lastSpawnAt = 0
    storm.failures = 0
    for (let i = 0; i < 5; i++) storm._scheduleReconnect('socketClosed')
    check('the first plain retry is quick', delays[0], 6000)
    check('the retries back off', delays[2], 24_000)
    check('the backoff stops at the cap', delays[4], 60_000)
    storm.dispose()

    // "you are already online" is not a connection failure, but a lock that
    // never clears must still slow down.
    const locked = makeSession(() => new FakeBot())
    locked.config.RECONNECT_SESSION_LOCK_DELAY = 10_000
    locked.config.RECONNECT_MAX_DELAY = 60_000
    const lockDelays = []
    locked._armReconnect = (ms) => {
      lockDelays.push(ms)
    }
    locked.start()
    for (let i = 0; i < 6; i++) locked._scheduleReconnect('You are already online!')
    check('the first lock retries quickly', lockDelays[0] >= 10_000 && lockDelays[0] < 13_000, true)
    check('a permanent lock backs off', lockDelays[1] >= 20_000, true)
    check('the lock delay stops at the cap', lockDelays[5] <= 62_000, true)
    check('the lock is not a connection failure', locked.failures, 0)
    locked.dispose()
  }

  console.log('\n--- a mass disconnect spreads its retries ---')
  {
    // A shared network blip drops every account at once. Their 6 s retry must
    // not put every login and world load in the same second on the one JS
    // thread that also serves the website.
    const delays = []
    for (let i = 1; i <= 8; i++) {
      const spread = makeSession(() => new FakeBot())
      spread.config.RECONNECT_STAGGER_MS = 8000
      spread.accountKey = `user-9-${i}`
      spread._armReconnect = (ms) => delays.push(ms)
      spread.start()
      spread._scheduleReconnect('socketClosed')
      spread.dispose()
    }
    check('every retry starts at the base delay', delays.every((ms) => ms >= 6000 && ms < 14000), true)
    check('the retries do not all land on the same moment', new Set(delays).size > 1, true)
    const noStagger = makeSession(() => new FakeBot())
    const plain = []
    noStagger._armReconnect = (ms) => plain.push(ms)
    noStagger.start()
    noStagger._scheduleReconnect('socketClosed')
    check('without the setting the delay stays exact', plain[0], 6000)
    noStagger.dispose()
  }

  console.log('\n--- a session the server timed out is a proxy failure ---')
  {
    const stalled = makeSession(() => new FakeBot())
    stalled.proxy = { host: '127.0.0.1', port: 1083, egress: 3 }
    stalled.start()
    const repairs = []
    stalled.on('proxyTrouble', (info) => repairs.push(info))
    stalled._scheduleReconnect('disconnect.timeout You were kicked from SMP-AFK-3:')
    if (stalled.reconnectTimer) {
      clearTimeout(stalled.reconnectTimer)
      stalled.reconnectTimer = null
    }
    stalled._scheduleReconnect('disconnect.timeout You were kicked from SMP-AFK-3:')
    check('a timed-out proxied session asks for a repair', repairs.length, 1)
    check('the repair names the exit', repairs[0] && repairs[0].egress, 3)
    stalled.dispose()

    const directTimeout = makeSession(() => new FakeBot())
    directTimeout.start()
    let directRepairs = 0
    directTimeout.on('proxyTrouble', () => {
      directRepairs += 1
    })
    directTimeout._scheduleReconnect('disconnect.timeout You were kicked from SMP-AFK-3:')
    if (directTimeout.reconnectTimer) {
      clearTimeout(directTimeout.reconnectTimer)
      directTimeout.reconnectTimer = null
    }
    directTimeout._scheduleReconnect('disconnect.timeout You were kicked from SMP-AFK-3:')
    check('a direct session never asks for a proxy repair', directRepairs, 0)
    directTimeout.dispose()
  }

  console.log('\n--- the tab list is kept without scanning entities ---')
  {
    // Live profile: mineflayer's player_info handler scanned every entity for
    // every one of ~600 players, per packet, per account. That scan was the
    // single largest CPU cost and starved the web server.
    const bot = new FakeBot()
    bot.players = {}
    bot.uuidToUsername = {}
    bot.entities = {}
    bot._playerFromUUID = (uuid) => Object.values(bot.players).find((p) => p.uuid === uuid)
    for (let i = 0; i < 200; i++) {
      bot.players[`player${i}`] = { username: `player${i}`, uuid: `uuid-${i}` }
    }

    const joined = []
    const left = []
    bot.on('playerJoined', (player) => joined.push(player))
    bot.on('playerLeft', (player) => left.push(player))
    let chatKeysDecoded = 0
    bot._protocolPlayerInfo = [() => { chatKeysDecoded++ }]
    bot._protocolPlayerRemove = []

    const session = makeSession(() => bot)
    session._tuneBot(bot)

    check('an existing uuid resolves', bot._playerFromUUID('uuid-150').username, 'player150')
    check('an unknown uuid resolves to nothing', bot._playerFromUUID('uuid-nope'), undefined)
    check('the unknown uuid is not re-scanned', bot._playerFromUUID('uuid-nope'), undefined)

    bot._client.emit('player_info', {
      action: { update_latency: true, add_player: false, update_game_mode: false },
      data: [{ uuid: 'uuid-1', latency: 42 }],
    })
    check('a latency-only sweep is ignored', joined.length, 0)
    check('the tab-list size is still counted', bot.playerCount, 1)

    bot._client.emit('player_info', {
      action: { add_player: true, update_latency: false, update_game_mode: false },
      data: [{ uuid: 'uuid-new', player: { name: 'newbie' } }],
    })
    check('chat keys are not decoded for an AFK slot', chatKeysDecoded, 0)
    check('an added player is indexed', bot.uuidToUsername['uuid-new'], 'newbie')
    check('an added player joins once', joined.length, 1)
    check('an added player is listed', bot.players.newbie && bot.players.newbie.uuid, 'uuid-new')

    bot._client.emit('player_info', {
      action: { add_player: true },
      data: [{ uuid: 'uuid-new', player: { name: 'newbie' } }],
    })
    check('a repeat add does not join twice', joined.length, 1)

    bot._client.emit('player_remove', { players: ['uuid-new'] })
    check('a removed player leaves once', left.length, 1)
    check('the removed name is gone', bot.uuidToUsername['uuid-new'], undefined)
    check('the removed player is gone', bot.players.newbie, undefined)

    // older protocol shape: `action` is a string and the name is on the entry
    bot._client.emit('player_info', {
      action: 'add_player',
      data: [{ uuid: 'uuid-legacy', name: 'legacy' }],
    })
    check('a legacy add is indexed', bot.uuidToUsername['uuid-legacy'], 'legacy')
    check('a legacy add joins once', joined.length, 2)

    // An 800 player lobby has a join/leave every second: those must update the
    // map in place, never rebuild it (a rebuild per event was 15% of the CPU).
    const indexRef = bot._fastPlayerIndex
    for (let i = 0; i < 200; i++) {
      const player = { username: `j${i}`, uuid: `join-${i}` }
      bot.players[player.username] = player
      bot.emit('playerJoined', player)
    }
    check('joins update the index in place', bot._fastPlayerIndex === indexRef, true)
    check('the newest join resolves', bot._playerFromUUID('join-199').username, 'j199')
    for (let i = 0; i < 200; i++) {
      const player = bot.players[`j${i}`]
      delete bot.players[`j${i}`]
      bot.emit('playerLeft', player)
    }
    check('leaves update the index in place', bot._fastPlayerIndex === indexRef, true)
    check('a departed player is gone', bot._playerFromUUID('join-0'), undefined)
    session.dispose()
  }

  console.log('\n--- unused packet listeners are dropped ---')
  {
    const bot = new FakeBot()
    bot.players = {}
    bot.uuidToUsername = {}
    const session = makeSession(() => bot)
    for (const packet of ['world_particles', 'scoreboard_score', 'title', 'playerlist_header']) {
      bot._client.on(packet, () => {})
    }
    bot._client.on('sound_effect', () => {})
    bot._client.on('update_time', () => {})
    session._tuneBot(bot)
    check('particles are not parsed', bot._client.listenerCount('world_particles'), 0)
    check('scoreboard lines are not parsed', bot._client.listenerCount('scoreboard_score'), 0)
    check('titles are not parsed', bot._client.listenerCount('title'), 0)
    check('the tab-list header is not parsed', bot._client.listenerCount('playerlist_header'), 0)
    check('sound is kept for macros', bot._client.listenerCount('sound_effect'), 1)
    check('time is kept for macros', bot._client.listenerCount('update_time'), 1)
    session.dispose()
  }

  console.log('\n--- chat history is capped even when the plugin arrives late ---')
  {
    const bot = new FakeBot()
    bot.players = {}
    bot.uuidToUsername = {}
    const session = makeSession(() => bot)
    // inject_allowed can fire before the chat plugin creates the array, which
    // is why the old cap silently never applied and the history grew to 1024.
    session._tuneBot(bot)
    const history = []
    history.capacity = 1024
    for (let i = 0; i < 200; i++) history.push({ text: `message ${i}` })
    bot._client._lastChatHistory = history
    bot.emit('login')
    check('the history capacity is bounded after login', history.capacity, 16)
    check('old chat entries are dropped', history.length, 16)
    check('the newest chat entry survives', history[history.length - 1].text, 'message 199')

    const live = new FakeBot()
    live.players = {}
    live.uuidToUsername = {}
    live._client._lastChatHistory = history
    const second = makeSession(() => live)
    second._tuneBot(live)
    check('a history that already exists is capped immediately', history.capacity, 16)
    session.dispose()
    second.dispose()
  }

  console.log('\n--- a direct join is bound to the game socket address ---')
  {
    const https = require('https')
    const server = net.createServer((socket) => socket.on('error', () => {}))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port

    let options = null
    const session = makeSession((opts) => {
      options = opts
      return new FakeBot()
    })
    session._resolveTarget = async () => ({ host: 'localhost', port })
    session.start()

    check('a direct session still gets a connector', typeof options.connect, 'function')
    check('a direct join uses a local-address agent', options.agent instanceof https.Agent, true)

    const client = new EventEmitter()
    let handed = null
    client.setSocket = (socket) => {
      handed = socket
    }
    const connected = new Promise((resolve) => client.once('connect', resolve))
    options.connect(client)
    await connected

    check('the direct socket is handed to minecraft-protocol', !!handed, true)
    check('the game socket prefers IPv4', handed?.remoteAddress, '127.0.0.1')
    check('the local address is remembered', session.directLocalAddress, handed?.localAddress)
    check(
      'the join agent is bound to the game socket address',
      options.agent.localAddress,
      handed?.localAddress
    )
    check('the join agent uses the same family', options.agent.family, 4)
    handed.destroy()
    session.dispose()
    await new Promise((resolve) => server.close(resolve))
  }

  console.log('\n--- the auth agent tunnels https through the same socks proxy ---')
  {
    const https = require('https')
    const tls = require('tls')
    const { socksHttpsAgent } = require('./egress')
    const { server, port } = await startFakeSocks()
    const originalConnect = tls.connect
    let seen = null
    tls.connect = (options) => {
      seen = options
      const fakeSocket = new EventEmitter()
      fakeSocket.destroy = () => {}
      setImmediate(() => fakeSocket.emit('secureConnect'))
      return fakeSocket
    }
    try {
      const agent = socksHttpsAgent({ proxyHost: '127.0.0.1', proxyPort: port, timeout: 2000 })
      check('the agent is a normal https agent', agent instanceof https.Agent, true)
      const secure = await new Promise((resolve, reject) => {
        const returned = agent.createConnection(
          { host: 'sessionserver.mojang.com', port: 443 },
          (err, socket) => (err ? reject(err) : resolve(socket))
        )
        if (returned) resolve(returned)
      })
      check('a tls socket is returned', !!secure, true)
      check('the mojang hostname is kept for sni', seen && seen.servername, 'sessionserver.mojang.com')
      check('tls wraps the socks socket', !!seen && seen.socket instanceof net.Socket, true)
      if (seen && seen.socket) seen.socket.destroy()
    } finally {
      tls.connect = originalConnect
      server.close()
    }
  }

  console.log('\n--- SRV lookup only happens where it is needed ---')
  {
    const session = makeSession(() => new FakeBot())
    const nonDefault = await session._resolveTarget('example.org', 25566)
    check(
      'no SRV lookup outside the default port',
      nonDefault.host === 'example.org' && nonDefault.port === 25566,
      true
    )
    const ip = await session._resolveTarget('127.0.0.1', 25565)
    check('an IP target is left alone', ip.host === '127.0.0.1' && ip.port === 25565, true)
    session.dispose()
  }

  console.log('\n--- an expired minecraft token refreshes instead of looping ---')
  {
    let bot = null
    let authCalls = 0
    const session = makeSession(() => {
      bot = new FakeBot()
      return bot
    })
    session.authModule = {
      authenticate: async () => {
        authCalls += 1
        return { username: 'TestPlayer', uuid: 'uuid', accessToken: `token-${authCalls}` }
      },
    }
    session.start()
    await tick()
    await session.auth()
    check('the first profile is cached', authCalls, 1)

    bot.emit('error', new Error('ForbiddenOperationException'))
    await tick()
    check('the stale profile is dropped', session.authPromise, null)
    check('a quick refresh is armed', !!session.reconnectTimer, true)
    check('still desired', session.desired, true)
    check('not paused yet', session.authFailed, null)

    await session.auth()
    check('the next auth asks for a fresh profile', authCalls, 2)

    // simulate the refreshed token failing too: the slot must ask for /auth
    // instead of counting to 1000+ reconnects
    if (session.reconnectTimer) clearTimeout(session.reconnectTimer)
    session.reconnectTimer = null
    await session._connect()
    const refreshedBot = bot
    refreshedBot.emit('error', new Error('ForbiddenOperationException'))
    await tick()
    check('a second expiry needs auth', session.state(), 'needs auth')
    check('no reconnect timer is left', session.reconnectTimer, null)
    check('it tells the user what to do', /\/auth/.test(session.authFailed || ''), true)
    session.dispose()
  }

  console.log('\n--- a missing minecraft profile asks for a sign-in instead of looping ---')
{
 const bot = new FakeBot()
 const session = makeSession(() => bot)
 session.start()
 bot.emit('error', new Error('Profile not found, please restart your launcher if you recently created your profile'))
 await tick()
 check('the slot stops retrying', session.state(), 'needs auth')
 check('no reconnect is armed', session.reconnectTimer, null)
 check('the kick path reports the same reason', /profile not found/i.test(session.authFailed || ''), true)
 session.dispose()

 const kicked = new FakeBot()
 const second = makeSession(() => kicked)
 second.start()
 kicked.emit('kicked', 'Profile not found, please restart your launcher if you recently created your profile')
 await tick()
 check('a kick with the same text also needs auth', second.state(), 'needs auth')
 second.dispose()
}

console.log('\n--- errors do not escape the slot ---')
  {
    let bot = null
    const session = makeSession(() => {
      bot = new FakeBot()
      return bot
    })
    session.start()

    let threw = false
    try {
      // exactly the orange pi failure shape: an EPIPE on the minecraft socket
      bot.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
    } catch (_) {
      threw = true
    }
    check('the error event is absorbed', threw, false)

    let later = false
    setTimeout(() => {
      later = true
      check('the process still runs afterwards', later, true)
      session.dispose()
      console.log(`\n${pass} passed, ${fail} failed`)
      if (fail) process.exitCode = 1
    }, 50)
  }
}

async function checkStarvedSlot() {
  // Start on a fresh macrotask: the suites above leave timers on the queue
  // and `tick()` alone would not let the connect work run yet.
  await new Promise((resolve) => setTimeout(resolve, 20))
  console.log('\n--- a lost login turn does not silence the slot ---')
  const { ConnectQueue } = require('./connect-queue')
  const queue = new ConnectQueue({ gapMs: 0, unref: false })
  // another account of the same route holds the only permit
  const holder = queue.tryAcquire('example.org:25565:direct', {})
  const waiting = makeSession(() => {
    throw new Error('the socket must not open while waiting')
  })
  waiting.connectQueue = queue
  waiting.start()
  for (let i = 0; i < 60; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    if (waiting._gatePending) break
  }
  check('the slot takes a login turn', waiting.state() === 'queued' || !!waiting.bot, true)
  // a teardown clears the wait token, exactly like a kick or a /stop does
  waiting._teardown()
  holder.release()
  for (let i = 0; i < 20 && !waiting.reconnectTimer; i += 1) await tick()
  check('the slot arms a retry instead of going silent', !!waiting.reconnectTimer, true)
  check('it still wants to be online', waiting.desired, true)
  if (waiting.reconnectTimer) clearTimeout(waiting.reconnectTimer)
  waiting.dispose()
}

run()
  .then(checkStarvedSlot)
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })

