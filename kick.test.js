const { describeReason } = require('./kick')

// The exact payload donutsmp.net sent in the live run
const realNbtKick = {
  type: 'compound',
  value: {
    extra: {
      type: 'list',
      value: {
        type: 'compound',
        value: [
          { color: { type: 'string', value: 'red' }, text: { type: 'string', value: 'You are already online\n' } },
          { color: { type: 'string', value: 'gray' }, text: { type: 'string', value: 'You are connected to proxy: ' } },
          { color: { type: 'string', value: 'white' }, text: { type: 'string', value: 'b44509b18f3a\n' } },
          { color: { type: 'string', value: 'gray' }, text: { type: 'string', value: 'Connect reason: ' } },
          { color: { type: 'string', value: 'white' }, text: { type: 'string', value: 'proxy request-join-cache login' } },
        ],
      },
    },
    text: { type: 'string', value: '' },
  },
}

const cases = [
  [realNbtKick, 'You are already online\nYou are connected to proxy: b44509b18f3a\nConnect reason: proxy request-join-cache login'],
  ['Plain string kick', 'Plain string kick'],
  [null, 'unknown reason'],
  [undefined, 'unknown reason'],
  [{ type: 'string', value: 'Kicked for being AFK' }, 'Kicked for being AFK'],
  [12345, '12345'],
  [
    // Velocity's backend timeout, exactly as Hugo SMP sent it: two leaves with
    // nothing between them used to glue together as "disconnect.timeoutYou...".
    {
      type: 'compound',
      value: {
        extra: {
          type: 'list',
          value: {
            type: 'compound',
            value: [
              { text: { type: 'string', value: 'disconnect.timeout' } },
              { text: { type: 'string', value: 'You were kicked from SMP-AFK-3:' } },
            ],
          },
        },
      },
    },
    'disconnect.timeout You were kicked from SMP-AFK-3:',
  ],
  // Some proxies stringify the component themselves. The dashboard used to show
  // the whole JSON blob; it should show the message and drop the colour codes.
  ['{"text":"§cDu bist bereits auf dem Server!"}', 'Du bist bereits auf dem Server!'],
  [
    '{"bold":false,"italic":false,"text":"§cBitte warte etwas, bevor du dich erneut verbindest."}',
    'Bitte warte etwas, bevor du dich erneut verbindest.',
  ],
  ['§aWelcome back!', 'Welcome back!'],
]

let pass = 0, fail = 0
for (const [input, expected] of cases) {
  const got = describeReason(input)
  const ok = got === expected
  ok ? pass++ : fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  -> ${JSON.stringify(got)}`)
  if (!ok) console.log(`      expected ${JSON.stringify(expected)}`)
}
console.log(`\n${pass} passed, ${fail} failed`)