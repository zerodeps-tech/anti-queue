const CRC_TABLE = (() => {
  const t = new Uint32Array(256)

  for (let i = 0; i < 256; i++) {
    let c = i

    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }

    t[i] = c >>> 0
  }

  return t
})()

/**
 * @param {Buffer} buf
 * @returns {number}
 */
export default function crc32(buf) {
  let c = 0 ^ -1

  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }

  return (c ^ -1) >>> 0
}
