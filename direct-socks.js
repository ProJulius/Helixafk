'use strict'

/**
 * A tiny loopback SOCKS5 CONNECT proxy that leaves through the machine's
 * normal route. One egress slot can use it so an account gets the home
 * public IPv4 instead of Cloudflare WARP's shared IPv4. Binding is fixed
 * to 127.0.0.1: it is an egress for the local bot only, never a public
 * open relay.
 */

const net = require('net')

const CONNECT_TIMEOUT_MS = 20_000

function reply(socket, code) {
  // SOCKS5 reply, IPv4 BND.ADDR 0.0.0.0 and BND.PORT 0.
  socket.write(Buffer.from([0x05, code, 0x00, 0x01, 0, 0, 0, 0, 0, 0]))
}

function handle(client) {
  let stage = 'greeting'
  let buffer = Buffer.alloc(0)
  let target = null

  client.setTimeout(CONNECT_TIMEOUT_MS, () => client.destroy())
  client.on('error', () => client.destroy())

  const connect = (host, port) => {
    const upstream = net.connect({ host, port })
    upstream.setTimeout(CONNECT_TIMEOUT_MS, () => upstream.destroy())
    upstream.once('connect', () => {
      client.setTimeout(0)
      upstream.setTimeout(0)
      reply(client, 0x00)
      client.pipe(upstream)
      upstream.pipe(client)
    })
    upstream.once('error', () => {
      try { reply(client, 0x05) } catch (_) { /* client gone */ }
      client.destroy()
    })
    target = upstream
  }

  client.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk])

    if (stage === 'greeting') {
      if (buffer.length < 2) return
      if (buffer[0] !== 0x05) return client.destroy()
      const methods = buffer[1]
      if (buffer.length < 2 + methods) return
      const offered = buffer.subarray(2, 2 + methods)
      if (!offered.includes(0x00)) {
        client.write(Buffer.from([0x05, 0xff]))
        return client.destroy()
      }
      buffer = buffer.subarray(2 + methods)
      client.write(Buffer.from([0x05, 0x00]))
      stage = 'request'
    }

    if (stage === 'request') {
      if (buffer.length < 4) return
      if (buffer[0] !== 0x05 || buffer[1] !== 0x01) {
        reply(client, 0x07)
        return client.destroy()
      }
      const atyp = buffer[3]
      let offset = 4
      let host
      if (atyp === 0x01) {
        if (buffer.length < offset + 4 + 2) return
        host = Array.from(buffer.subarray(offset, offset + 4)).join('.')
        offset += 4
      } else if (atyp === 0x04) {
        if (buffer.length < offset + 16 + 2) return
        const parts = []
        for (let i = 0; i < 16; i += 2) parts.push(buffer.readUInt16BE(offset + i).toString(16))
        host = parts.join(':')
        offset += 16
      } else if (atyp === 0x03) {
        if (buffer.length < offset + 1) return
        const length = buffer[offset]
        if (buffer.length < offset + 1 + length + 2) return
        host = buffer.subarray(offset + 1, offset + 1 + length).toString('utf8')
        offset += 1 + length
      } else {
        reply(client, 0x08)
        return client.destroy()
      }
      const port = buffer.readUInt16BE(offset)
      connect(host, port)
      stage = 'connected'
      return
    }
  })

  client.on('close', () => { if (target) target.destroy() })
}

function start(port) {
  const server = net.createServer(handle)
  server.on('error', (err) => {
    console.error(`[direct-socks] ${err.message}`)
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', () => {
    console.log(`[direct-socks] listening on 127.0.0.1:${port}`)
  })
  const stop = () => server.close(() => process.exit(0))
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  return server
}

if (require.main === module) {
  const port = Number(process.argv[2])
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('usage: node direct-socks.js <port>')
    process.exit(1)
  }
  start(port)
}

module.exports = { start }