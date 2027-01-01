package expo.modules.audio

import java.nio.ByteBuffer
import org.junit.Assert.*
import org.junit.Test

class FlacSeekTest {
  private fun header(block: Int) = ByteBuffer.allocate(42).apply {
    putInt(0x664c6143) // fLaC
    putInt(34)
    putShort(block.toShort())
    putShort(block.toShort())
  }.array()

  @Test fun studioExportAt113Seconds() {
    val rate = 48_000
    val start = 113 * rate
    val blockStart = start / 4096 * 4096
    val timeUs = blockStart * 1_000_000L / rate
    val pcm = ByteBuffer.allocateDirect(4096 * 4)
    repeat(4096) { pcm.putInt(blockStart + it) }
    pcm.flip()
    assertEquals(85_334L, FlacSeek.prerollUs(header(4096), rate))
    assertTrue(FlacSeek.trim(pcm, 113_000_000L - timeUs, rate, 4))
    assertEquals(3200, pcm.remaining() / 4)
    assertEquals(start, pcm.getInt(pcm.position()))
    assertEquals(240_000, pcm.remaining() / 4 + 118 * rate - blockStart - 4096)
  }

  @Test fun packetBoundariesAndTail() {
    // Partial final block and a decoder buffer with a nonzero starting offset.
    val pcm = ByteBuffer.allocate(3328 * 4 + 12).apply { position(12) }
    assertFalse(FlacSeek.trim(pcm, 69_334, 48_000, 4))
    assertFalse(FlacSeek.trim(pcm, 0, 48_000, 4))
    assertFalse(FlacSeek.trim(pcm, -1, 48_000, 4))
    assertEquals(12, pcm.position())
    assertTrue(FlacSeek.trim(pcm, 68_334, 48_000, 4))
    assertEquals(48, pcm.remaining() / 4)
  }

  @Test fun allMillisecondOffsetsAcrossRatesAndLayouts() {
    for (rate in listOf(44_100, 48_000, 96_000)) {
      for (stride in listOf(2, 4, 6, 8)) {
        val pcm = ByteBuffer.allocate(4096 * stride)
        for (ms in 1L..1000) {
          val target = (rate * ms + 500) / 1000
          val block = target / 4096 * 4096
          val timeUs = block * 1_000_000L / rate
          pcm.clear()
          val delta = ms * 1000 - timeUs
          if (delta > 0) assertTrue(FlacSeek.trim(pcm, delta, rate, stride))
          assertEquals(target, block + pcm.position() / stride)
        }
      }
    }
  }

  @Test fun invalidInputDoesNotChangePosition() {
    assertEquals(0L, FlacSeek.prerollUs(null, 48_000))
    assertEquals(0L, FlacSeek.prerollUs(ByteArray(12), 48_000))
    assertEquals(0L, FlacSeek.prerollUs(header(0), 48_000))
    assertEquals(0L, FlacSeek.prerollUs(header(4096), 0))
    val pcm = ByteBuffer.allocate(123)
    assertFalse(FlacSeek.trim(pcm, 100, 48_000, 4))
    assertFalse(FlacSeek.trim(pcm, 100, 48_000, 0))
    assertFalse(FlacSeek.trim(pcm, Long.MAX_VALUE, 48_000, 1))
    assertEquals(0, pcm.position())
  }
}
