'use strict'

/**
 * A faster drop-in for minecraft-protocol's framing `Splitter`.
 *
 * The stock splitter does `Buffer.concat([this.buffer, chunk])` on every TCP
 * chunk. A big frame (the registry/login payload is several MB on modern
 * versions) therefore copies the whole partially received frame once per
 * 64 KB chunk - quadratic work and a fresh PartialReadError per chunk - while
 * the single JS thread that also serves the website is busy.
 *
 * This version keeps the received chunks in a list and copies every byte of a
 * frame exactly once, when the frame is complete. It also remembers the frame
 * length it already read, so waiting for the rest of a big frame no longer
 * throws an error per chunk.
 */

let Transform
try {
  Transform = require('readable-stream').Transform
} catch (_) {
  Transform = require('stream').Transform
}
const [readVarInt, writeVarInt, sizeOfVarInt] = require('protodef').types.varint

const LEGACY_PING_PACKET_ID = 0xfe

class FastSplitter extends Transform {
  constructor () {
    super()
    /** @type {Buffer[]} received bytes that do not form a whole frame yet */
    this.parts = []
    /** total bytes waiting in `parts` */
    this.length = 0
    /** the length prefix of the frame currently being received */
    this.frame = null
    this.recognizeLegacyPing = false
  }

  /** copy the first `count` received bytes without consuming them */
  _peek (count) {
    const first = this.parts[0]
    if (first && first.length >= count) return first
    const out = Buffer.allocUnsafe(count)
    let written = 0
    for (const part of this.parts) {
      const take = Math.min(part.length, count - written)
      part.copy(out, written, 0, take)
      written += take
      if (written >= count) break
    }
    return out
  }

  /** remove and return the first `count` received bytes */
  _take (count) {
    if (count <= 0) return Buffer.alloc(0)
    const first = this.parts[0]
    if (first && first.length === count) {
      this.parts.shift()
      this.length -= count
      return first
    }
    if (first && first.length > count) {
      this.parts[0] = first.subarray(count)
      this.length -= count
      return first.subarray(0, count)
    }
    const out = Buffer.allocUnsafe(count)
    let written = 0
    while (written < count) {
      const part = this.parts[0]
      const take = Math.min(part.length, count - written)
      part.copy(out, written, 0, take)
      written += take
      if (take === part.length) this.parts.shift()
      else this.parts[0] = part.subarray(take)
    }
    this.length -= count
    return out
  }

  _transform (chunk, enc, cb) {
    if (chunk && chunk.length) {
      this.parts.push(chunk)
      this.length += chunk.length
    }
    for (;;) {
      if (this.length === 0) break

      if (this.recognizeLegacyPing && this._peek(1)[0] === LEGACY_PING_PACKET_ID) {
        const header = Buffer.alloc(sizeOfVarInt(LEGACY_PING_PACKET_ID))
        writeVarInt(LEGACY_PING_PACKET_ID, header, 0)
        let payload = this._take(this.length).subarray(1)
        if (payload.length === 0) payload = Buffer.from('\0')
        this.frame = null
        this.push(Buffer.concat([header, payload]))
        continue
      }

      if (!this.frame) {
        const head = this.parts[0] && this.parts[0].length >= 5
          ? this.parts[0]
          : this._peek(Math.min(this.length, 5))
        try {
          const { value, size } = readVarInt(head, 0)
          this.frame = { value, size }
        } catch (e) {
          if (e.partialReadError) break
          throw e
        }
      }

      const { value, size } = this.frame
      if (this.length < size + value) break
      const frame = this._take(size + value)
      this.frame = null
      this.push(frame.subarray(size))
    }
    return cb()
  }
}

function createFastSplitter () {
  return new FastSplitter()
}

module.exports = { FastSplitter, createFastSplitter }
