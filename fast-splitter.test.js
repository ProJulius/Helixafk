'use strict'

/**
 * The framing splitter replacement must behave exactly like the stock one:
 * same frames, same order, whatever size the TCP chunks arrive in.
 */

const { createFastSplitter } = require('./fast-splitter')
const framing = require('minecraft-protocol/src/transforms/framing')

let pass = 0
let fail = 0
const check = (name, got, expected) => {
  const ok = got === expected
  if (ok) pass++
  else fail++
  let line = (ok ? 'PASS' : 'FAIL') + '  ' + name
  if (!ok) line += '\n        got ' + JSON.stringify(got) + ', expected ' + JSON.stringify(expected)
  console.log(line)
}

/** a deterministic pseudo random generator so a failure is reproducible */
function rng (seed) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

/** frame the payloads exactly like mineflayer's client does when it sends */
function frameAll (payloads) {
  const framer = framing.createFramer()
  const out = []
  framer.on('data', (data) => out.push(data))
  for (const payload of payloads) framer.write(payload)
  return Buffer.concat(out)
}

/** push bytes through a splitter in chunks of the given sizes */
function splitWith (splitter, bytes, sizes) {
  const frames = []
  const errors = []
  splitter.on('data', (data) => frames.push(data))
  splitter.on('error', (err) => errors.push(err))
  let offset = 0
  let index = 0
  while (offset < bytes.length) {
    const size = sizes[index % sizes.length]
    index += 1
    splitter.write(bytes.subarray(offset, Math.min(offset + size, bytes.length)))
    offset += size
  }
  return { frames, errors }
}

const payloads = []
let total = 0
const random = rng(20261206)
for (let i = 0; i < 120; i++) {
  // tiny packets, normal packets and frames with a multi-byte length prefix
  const size = i % 17 === 0 ? 1 + Math.floor(random() * 300000) : 1 + Math.floor(random() * 400)
  const payload = Buffer.allocUnsafe(size)
  for (let b = 0; b < size; b++) payload[b] = Math.floor(random() * 256)
  payloads.push(payload)
  total += size
}
const wire = frameAll(payloads)
check('the test wire holds every payload and its length prefix', wire.length > total, true)

const chunkPlans = [
  { name: 'typical 64 KB TCP chunks', sizes: [65536] },
  { name: 'awkward prime chunks', sizes: [3, 7, 4093, 1, 2] },
  { name: 'everything in one chunk', sizes: [wire.length] },
  { name: 'random sizes', sizes: Array.from({ length: 40 }, () => 1 + Math.floor(random() * 70000)) },
]

const stock = splitWith(framing.createSplitter(), wire, [65536])
check('the stock splitter produces every frame', stock.frames.length, payloads.length)

// the slowest possible delivery path is checked on a small wire instead
const smallWire = frameAll(payloads.slice(0, 6))
{
  const { frames, errors } = splitWith(createFastSplitter(), smallWire, [1])
  check('no errors one byte at a time', errors.length, 0)
  check('every frame arrives one byte at a time', frames.length, 6)
  let identical = true
  for (let i = 0; i < 6; i++) identical = identical && Buffer.compare(frames[i], payloads[i]) === 0
  check('the payloads are byte identical one byte at a time', identical, true)
}

for (const plan of chunkPlans) {
  const { frames, errors } = splitWith(createFastSplitter(), wire, plan.sizes)
  check('no errors with ' + plan.name, errors.length, 0)
  check('every frame arrives with ' + plan.name, frames.length, payloads.length)
  let identical = frames.length === payloads.length
  for (let i = 0; identical && i < payloads.length; i++) {
    identical = Buffer.compare(frames[i], payloads[i]) === 0
  }
  check('the payloads are byte identical with ' + plan.name, identical, true)
}

// a frame split across writes must not be emitted before it is complete
{
  const splitter = createFastSplitter()
  const frames = []
  splitter.on('data', (data) => frames.push(data))
  const payload = Buffer.alloc(200000, 7)
  const bytes = frameAll([payload])
  splitter.write(bytes.subarray(0, 100000))
  check('a half frame is not emitted', frames.length, 0)
  check('the pending frame length is remembered', splitter.frame.value, payload.length)
  splitter.write(bytes.subarray(100000))
  check('the completed frame is emitted once', frames.length, 1)
  check('it carries the whole payload', frames[0].length, payload.length)
  check('the pending length is cleared', splitter.frame, null)
  check('nothing is left buffered', splitter.length, 0)
}

// a zero length frame is skipped by the stream, exactly like before
{
  const splitter = createFastSplitter()
  const frames = []
  splitter.on('data', (data) => frames.push(data))
  const bytes = frameAll([Buffer.alloc(0), Buffer.from('next')])
  splitter.write(bytes)
  check('the empty frame is dropped', frames.length, 1)
  check('the next frame survives', frames[0].toString(), 'next')
}

console.log('\n' + pass + ' passed, ' + fail + ' failed')
process.exit(fail ? 1 : 0)