package expo.modules.audio

import java.nio.ByteBuffer

// Media3 timestamps are integer microseconds. A block timestamp can be
// rounded down by a fraction of a sample, so round the difference once.
internal object FlacSeek {
  fun prerollUs(header: ByteArray?, rate: Int): Long {
    // FLAC signature, metadata header, then STREAMINFO min/max block sizes.
    if (header == null || header.size < 42 || rate <= 0 ||
        header[0] != 0x66.toByte() || header[1] != 0x4c.toByte() ||
        header[2] != 0x61.toByte() || header[3] != 0x43.toByte() ||
        (header[4].toInt() and 127) != 0) return 0
    val maxFrames = (header[10].toInt() and 255) * 256 + (header[11].toInt() and 255)
    if (maxFrames < 16) return 0
    return (maxFrames * 1_000_000L + rate - 1) / rate
  }

  // Keep only the suffix of the one decoded block overlapping the target.
  // Leave earlier blocks intact for the renderer's usual decode-only path.
  fun trim(buffer: ByteBuffer, deltaUs: Long, rate: Int, frameBytes: Int): Boolean {
    if (rate <= 0 || frameBytes <= 0 || deltaUs <= 0 || buffer.remaining() % frameBytes != 0) return false
    if (deltaUs > 65_535_000_000L / rate + 1) return false
    val frames = (deltaUs * rate + 500_000L) / 1_000_000L
    if (frames >= buffer.remaining() / frameBytes) return false
    buffer.position(buffer.position() + frames.toInt() * frameBytes)
    return true
  }
}
