'use strict'

/**
 * House style: professional sentence case, real punctuation, no emojis.
 * Every reply is capitalised like normal prose - the old all-lowercase rule is
 * gone.
 */

const {
  tone,
  clean,
  content,
  embed,
  okEmbed,
  badEmbed,
  infoEmbed,
  mutedEmbed,
  warnEmbed,
  hasEmoji,
  embedStrings,
  bullets,
  code,
  who,
  stripEmoji,
} = require('./style')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

/** the first meaningful letter must be uppercase. */
function startsCapitalised(text) {
  const trimmed = String(text).trim().replace(/^[-*]\s+/, '')
  if (!trimmed || !/^\p{L}/u.test(trimmed)) return true
  if (/^https?:\/\//i.test(trimmed)) return true
  return trimmed[0] === trimmed[0].toUpperCase()
}

console.log('--- stripEmoji / clean ---')
check('removes a pictograph', stripEmoji('hello \u{1F600} world') === 'hello  world')
check('removes a keycap', stripEmoji('1\uFE0F\u20E3 done') === '1 done')
check('removes a flag', stripEmoji('flag \u{1F1EC}\u{1F1E7} here') === 'flag  here')
check('clean trims blank lines', clean('a\n\n\n\nb') === 'a\n\nb')
check('clean keeps plain text', clean('plain text') === 'plain text')

console.log('\n--- hasEmoji ---')
check('detects emoji', hasEmoji('party \u{1F389}') === true)
check('ignores ascii', hasEmoji('plain - text (ok)') === false)
check('ignores arrows', hasEmoji('a -> b') === false)

console.log('\n--- tone (professional sentence case) ---')
check('capitalises the first word', tone('hello there') === 'Hello there')
check('keeps authored capitals', tone('AFK Slots Panel') === 'AFK Slots Panel')
check('does not lowercase names', tone('Message from Alice') === 'Message from Alice')
check('capitalises every sentence', tone('one thing. another thing! a third?') === 'One thing. Another thing! A third?')
check('capitalises every line', tone('first line\nsecond line') === 'First line\nSecond line')
check('capitalises list items', tone('- first\n- second') === '- First\n- Second')
check('fixes product names', tone('afk on discord and minecraft') === 'AFK on Discord and Minecraft')
check('fixes hugo smp', tone('auto sell on hugo smp') === 'Auto sell on Hugo SMP')
check('fixes dm and id', tone('your dm and your id') === 'Your DM and your ID')
check('preserves code spans', tone('linked to `SomeUser` ok') === 'Linked to `SomeUser` ok')
check('preserves mentions', tone('hey <@123456789> there') === 'Hey <@123456789> there')
check('preserves urls', tone('go to https://example.com/Path Now') === 'Go to https://example.com/Path Now')
check('strips an emoji', tone('nice \u{1F600} work') === 'Nice  work')
check('empty stays empty', tone(null) === '')

console.log('\n--- content ---')
check('applies tone', content('stopped now') === 'Stopped now')
check('caps at 2000', content('a'.repeat(3000)).length === 2000)

console.log('\n--- bullets / code / who ---')
check('bullets', bullets(['one', 'two']) === '- one\n- two')
check('bullets empty', bullets([]) === '-')
check('code strips backticks', code('a`b') === '`ab`')
check('who keeps the id', who('123', 'name') === 'name (`123`)')

console.log('\n--- embeds are professional ---')
const payloads = [
  okEmbed('Slot started', 'your account is connecting now.', [
    { name: 'Server', value: code('donutsmp.net') },
    { name: 'Account', value: code('SomeUser') },
  ]),
  badEmbed('No slot for you', `you are not whitelisted. ask ${code('1280146743236890769')}.`),
  infoEmbed('Commands', 'every slot is one account.', [{ name: 'Your slot', value: bullets(['/start']) }]),
  mutedEmbed('Slot stopped', 'Minecraft is disconnected until you run /start.'),
  warnEmbed('Already running', 'your slot is already online.'),
  embed({ title: 'Your balance is $1,000.0m', description: 'balance $999,999,999', footer: 'Helix AFK slots' }),
]

for (const builder of payloads) {
  const data = builder.toJSON()
  const strings = embedStrings(data)
  const emoji = strings.filter((s) => hasEmoji(s))
  check(`no emoji in "${data.title}"`, emoji.length === 0, JSON.stringify(emoji))

  for (const text of strings) {
    check(`capitalised: "${text.slice(0, 40)}"`, startsCapitalised(text), text)
  }
}

console.log('\n--- reply content is professional ---')
for (const text of ['connecting to donutsmp.net', 'code: `abcd-efgh` expires in 15 minutes', '']) {
  const body = content(text)
  check(`content has no emoji: "${body.slice(0, 30)}"`, !hasEmoji(body), body)
  check(`content is capitalised: "${body.slice(0, 30)}"`, startsCapitalised(body), body)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
