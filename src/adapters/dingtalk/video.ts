/** Bounded MP4 box reader adapted from the Agnes Code DingTalk adapter. */
export function mp4Duration(bytes: Uint8Array): number | undefined {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  function visit(start: number, end: number, depth: number): number | undefined {
    if (depth > 3) return
    for (let offset = start; offset + 8 <= end; ) {
      let size = data.readUInt32BE(offset)
      let header = 8
      const type = data.toString('ascii', offset + 4, offset + 8)
      if (size === 1) {
        if (offset + 16 > end) return
        const large = data.readBigUInt64BE(offset + 8)
        if (large > BigInt(Number.MAX_SAFE_INTEGER)) return
        size = Number(large)
        header = 16
      } else if (size === 0) size = end - offset
      if (size < header || offset + size > end) return
      if (type === 'moov') {
        const duration = visit(offset + header, offset + size, depth + 1)
        if (duration) return duration
      }
      if (type === 'mvhd') {
        const body = offset + header
        const version = data[body]
        if ((version !== 0 && version !== 1) || body + (version === 1 ? 32 : 20) > offset + size) return
        const scale = data.readUInt32BE(body + (version === 1 ? 20 : 12))
        const ticks = version === 1 ? Number(data.readBigUInt64BE(body + 24)) : data.readUInt32BE(body + 16)
        const seconds = ticks / scale
        return scale > 0 && Number.isFinite(seconds) && seconds > 0 && seconds < 7 * 24 * 60 * 60
          ? Math.ceil(seconds)
          : undefined
      }
      offset += size
    }
  }
  return visit(0, data.length, 0)
}
