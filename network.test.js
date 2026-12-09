'use strict'

/**
 * the discord login hardening: retries, ipv4 preference, dns fallback.
 * nothing here touches the network.
 */

const dns = require('dns')
const network = require('./network')
const config = require('./config')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

;(async () => {
  console.log('--- retryable errors ---')
  {
    const timeout = new Error('Connect Timeout Error (attempted address: discord.com:443, timeout: 10000ms)')
    timeout.code = 'UND_ERR_CONNECT_TIMEOUT'
    check('a connect timeout is retryable', network.isRetryable(timeout) === true)
    check('a socket error is retryable', network.isRetryable(new Error('ECONNRESET')) === true)
    check('no error is retryable', network.isRetryable(null) === true)

    const invalid = new Error('An invalid token was provided.')
    invalid.code = 'TokenInvalid'
    check('an invalid token is fatal', network.isRetryable(invalid) === false)
    check('a missing token is fatal', network.isRetryable(Object.assign(new Error('x'), { code: 'TokenMissing' })) === false)
    check('a 401 is fatal', network.isRetryable(new Error('401: Unauthorized')) === false)
  }

  console.log('\n--- loginWithRetry ---')
  {
    const timeouts = [
      new Error('Connect Timeout Error (attempted address: discord.com:443, timeout: 10000ms)'),
      new Error('Connect Timeout Error (attempted address: discord.com:443, timeout: 10000ms)'),
    ]
    let calls = 0
    const fake = {
      login: async () => {
        calls++
        if (timeouts.length) throw timeouts.shift()
        return 'token'
      },
    }

    const delays = []
    const logs = []
    const ok = await network.loginWithRetry(fake, {
      config: { ...config, DISCORD_LOGIN_RETRIES: 5, DISCORD_RETRY_BASE_DELAY: 10 },
      log: (message) => logs.push(message),
      sleep: async (ms) => {
        delays.push(ms)
      },
    })

    check('eventually succeeds', ok === true)
    check('tried three times', calls === 3, String(calls))
    check('backed off between attempts', delays.length === 2 && delays[1] > delays[0], JSON.stringify(delays))
    check('logged the failure', logs.some((l) => /discord login failed/.test(l)), JSON.stringify(logs))
    check('named the real cause', logs.some((l) => /Connect Timeout Error/.test(l)), JSON.stringify(logs))
  }

  console.log('\n--- giving up ---')
  {
    let calls = 0
    const fake = {
      login: async () => {
        calls++
        throw new Error('Connect Timeout Error')
      },
    }

    let caught = null
    try {
      await network.loginWithRetry(fake, {
        config: { ...config, DISCORD_LOGIN_RETRIES: 3, DISCORD_RETRY_BASE_DELAY: 1 },
        log: () => {},
        sleep: async () => {},
      })
    } catch (err) {
      caught = err
    }
    check('retried every attempt', calls === 3, String(calls))
    check('rethrows the last error', !!caught && /Connect Timeout Error/.test(caught.message))
  }

  console.log('\n--- bad token does not loop ---')
  {
    let calls = 0
    const err = Object.assign(new Error('An invalid token was provided.'), { code: 'TokenInvalid' })
    const fake = {
      login: async () => {
        calls++
        throw err
      },
    }

    let caught = null
    try {
      await network.loginWithRetry(fake, {
        config: { ...config, DISCORD_LOGIN_RETRIES: 9, DISCORD_RETRY_BASE_DELAY: 1 },
        log: () => {},
        sleep: async () => {},
      })
    } catch (e) {
      caught = e
    }
    check('called login once', calls === 1, String(calls))
    check('threw straight away', caught === err)
  }

  console.log('\n--- dns order + dispatcher ---')
  {
    network.install({ ...config, DISCORD_IPV4_FIRST: true })
    if (typeof dns.getDefaultResultOrder === 'function') {
      check('ipv4 is preferred', dns.getDefaultResultOrder() === 'ipv4first', dns.getDefaultResultOrder())
    } else {
      check('ipv4 is preferred (assumed)', true)
    }

    const dispatcher = network.getDispatcher(config)
    check('dispatcher exists', !!dispatcher && typeof dispatcher.dispatch === 'function')
    check('dispatcher is reused', network.getDispatcher(config) === dispatcher)

    const options = network.restOptions(config)
    check('rest timeout raised', options.timeout === config.DISCORD_REQUEST_TIMEOUT, String(options.timeout))
    check('rest retries enabled', options.retries >= 3, String(options.retries))
    check('rest uses our dispatcher', options.agent === dispatcher)
    check('rest api base', options.api === config.DISCORD_API_BASE)

    const fresh = network.createDispatcher(config)
    check('a dispatcher can be built directly', typeof fresh.dispatch === 'function')
    await fresh.close().catch(() => {})
  }

  console.log('\n--- dns over https fallback ---')
  {
    const realLookup = dns.lookup
    const realFetch = global.fetch
    let fetched = []

    dns.lookup = (hostname, options, callback) => {
      const cb = typeof options === 'function' ? options : callback
      cb(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }))
    }

    global.fetch = async (url) => {
      fetched.push(url)
      return {
        ok: true,
        json: async () => ({ Answer: [{ type: 1, data: '162.159.128.233' }] }),
      }
    }

    const lookup = network.createLookup({ ...config, DISCORD_DOH_FALLBACK: true })
    const address = await new Promise((resolve, reject) => {
      lookup('discord.com', { family: 4 }, (err, ip) => (err ? reject(err) : resolve(ip)))
    })
    check('asked cloudflare over https', fetched.length === 1 && /name=discord\.com/.test(fetched[0]), fetched.join(','))
    check('returns the resolved ipv4', address === '162.159.128.233', String(address))

    // and it still reports a failure when everything is down
    global.fetch = async () => {
      throw new Error('offline')
    }
    const failure = await new Promise((resolve) => {
      lookup('discord.com', { family: 4 }, (err) => resolve(err))
    })
    check('fails loudly when the fallback fails too', !!failure && /ENOTFOUND/.test(failure.message), String(failure))

    dns.lookup = realLookup
    global.fetch = realFetch
  }

  console.log('\n--- server lookup still wins when it works ---')
  {
    const realLookup = dns.lookup
    let usedDoh = false
    const realFetch = global.fetch
    global.fetch = async () => {
      usedDoh = true
      return { ok: true, json: async () => ({ Answer: [] }) }
    }
    dns.lookup = (hostname, options, callback) => {
      const cb = typeof options === 'function' ? options : callback
      cb(null, '127.0.0.1', 4)
    }

    const lookup = network.createLookup(config)
    const address = await new Promise((resolve, reject) => {
      lookup('localhost', { family: 4 }, (err, ip) => (err ? reject(err) : resolve(ip)))
    })
    check('uses the system resolver', address === '127.0.0.1', String(address))
    check('does not call doh', usedDoh === false)

    dns.lookup = realLookup
    global.fetch = realFetch
  }

  await sleep(1)
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})().catch((err) => {
  console.error('suite crashed:', err)
  process.exit(1)
})
