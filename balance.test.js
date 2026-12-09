const { parseBalance, formatMillions, formatFull } = require('./balance')

let pass = 0, fail = 0
const check = (name, got, expected) => {
  const ok = got === expected
  ok ? pass++ : fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`}`)
}

console.log('--- parseBalance ---')
check('exact server format', parseBalance('You have $ 999,999,999'), 999999999)
check('no space after $', parseBalance('You have $999,999,999'), 999999999)
check('balance prefix', parseBalance('Balance: $1,234,567'), 1234567)
check('balance is', parseBalance('Your balance is $42,000'), 42000)
check('bare amount', parseBalance('$999,999,999'), 999999999)
check('zero', parseBalance('You have $0'), 0)
check('decimals', parseBalance('You have $ 12.50'), 12.5)
check('section codes', parseBalance('§aYou have §e$ 999,999,999'), 999999999)
check('styled banner', parseBalance('§l§aBALANCE §r§7» §f$1,000,000'), 1000000)
check('trailing rank', parseBalance('You have $999,999,999 (rank: donator)'), 999999999)
check('joins message', parseBalance('Player123 joined the game'), null)
check('no currency marker', parseBalance('You have 5 diamonds'), null)
check('motd', parseBalance('Welcome to DonutsMP!'), null)
check('incidental money', parseBalance('someone said $100 in chat'), null)
check('empty', parseBalance(''), null)
check('null', parseBalance(null), null)

console.log('\n--- formatMillions (1 decimal, lowercase suffix) ---')
check('999999999', formatMillions(999999999), '$1,000.0m')
check('1000000', formatMillions(1000000), '$1.0m')
check('1500000', formatMillions(1500000), '$1.5m')
check('1234567', formatMillions(1234567), '$1.2m')
check('0', formatMillions(0), '$0.0m')
check('null', formatMillions(null), 'unknown')

console.log('\n--- formatFull ---')
check('999999999', formatFull(999999999), '$999,999,999')
check('0', formatFull(0), '$0')

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)