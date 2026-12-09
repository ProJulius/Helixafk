'use strict'

/** redeem key codes: generation, normalisation, look-alike rejection. */

const crypto = require('crypto')
const {
  generateCode,
  normalizeCode,
  isValidCode,
  looksLikeCode,
  ALPHABET,
  LENGTH,
  LEGACY_ALPHABET,
  LEGACY_LENGTH,
} = require('./keys')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

console.log('--- alphabet ---')
check('16 characters', LENGTH === 16)
check('hexadecimal alphabet', ALPHABET === '0123456789ABCDEF')
check('only uppercase', ALPHABET === ALPHABET.toUpperCase())
check('no duplicated characters', new Set(ALPHABET).size === ALPHABET.length)
check('legacy keys stay 12 characters', LEGACY_LENGTH === 12)
check('legacy alphabet has no i', !LEGACY_ALPHABET.includes('I'))
check('legacy alphabet has no o', !LEGACY_ALPHABET.includes('O'))
check('legacy alphabet has no 0', !LEGACY_ALPHABET.includes('0'))
check('legacy alphabet has no 1', !LEGACY_ALPHABET.includes('1'))

console.log('\n--- generation ---')
{
  const code = generateCode()
  check(
    'four groups of four hex characters',
    /^[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/.test(code),
    code
  )
  check('uses only key characters', looksLikeCode(code), code)
  check('is a valid code', isValidCode(code))

  const many = new Set()
  for (let i = 0; i < 500; i++) many.add(generateCode())
  check('500 codes never collide', many.size === 500, `${many.size}/500`)

  const zeroBytes = generateCode((n) => new Uint8Array(n))
  check('all-zero entropy still yields a code', looksLikeCode(zeroBytes), zeroBytes)
  check('all-zero entropy is deterministic', zeroBytes === '0000-0000-0000-0000', zeroBytes)

  const highBytes = generateCode((n) => new Uint8Array(n).fill(255))
  check('high entropy stays in the alphabet', looksLikeCode(highBytes), highBytes)
  check('high entropy is deterministic', highBytes === 'FFFF-FFFF-FFFF-FFFF', highBytes)
}

console.log('\n--- normalisation ---')
{
  check('lowercase is accepted', normalizeCode('3ab3-481a-f840-18aa') === '3AB3-481A-F840-18AA')
  check('no dashes is accepted', normalizeCode('3ab3481af84018aa') === '3AB3-481A-F840-18AA')
  check('spaces are accepted', normalizeCode(' 3ab3 481a f840 18aa ') === '3AB3-481A-F840-18AA')
  check('junk is stripped', normalizeCode('3a!b3@48#1a$f8%40&18*aa') === '3AB3-481A-F840-18AA')
  check('legacy keys still normalise', normalizeCode('abcd-efgh-jklm') === 'ABCD-EFGH-JKLM')
  check('partial input is regrouped', normalizeCode('3ab3') === '3AB3')
  check('empty input is empty', normalizeCode('') === '')
  check('null input is empty', normalizeCode(null) === '')
  check('undefined input is empty', normalizeCode(undefined) === '')
  check('whitespace only is empty', normalizeCode('   ') === '')

  const canonical = generateCode(crypto.randomBytes)
  check('generated codes normalise to themselves', normalizeCode(canonical) === canonical)
  check('a messy version normalises back', normalizeCode(canonical.toLowerCase().replace(/-/g, ' ')) === canonical)
}

console.log('\n--- validation ---')
{
  check('a real code is valid', isValidCode(generateCode()))
  check('the example format is valid', isValidCode('3AB3-481A-F840-18AA'))
  check('too short is invalid', isValidCode('3AB3-481A') === false)
  check('a 13-character code is invalid', isValidCode('3AB3-481A-F84') === false)
  check('a 12-character legacy key is still valid', isValidCode('abcdefghjklm') === true)

  check('looksLikeCode accepts the hex alphabet', looksLikeCode('3AB3-481A-F840-18AA'))
  check('looksLikeCode accepts a legacy key', looksLikeCode('ABCD-EFGH-JKLM'))
  check('looksLikeCode rejects a non-hex letter', looksLikeCode('GAB3-481A-F840-18AA') === false)
  check('looksLikeCode rejects legacy i', looksLikeCode('IIII-IIII-IIII') === false)
  check('looksLikeCode rejects legacy 0', looksLikeCode('0000-0000-0000') === false)
  check('looksLikeCode rejects short input', looksLikeCode('3AB3') === false)
}

console.log('\n--- file safety ---')
{
  const code = generateCode()
  check('no path separators', !/[/\\]/.test(code))
  check('no spaces', !/\s/.test(code))
  check('no quotes', !/["'`]/.test(code))
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
