package expo.modules.audio

import android.content.Context
import android.os.Handler
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.audio.AudioRendererEventListener
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import androidx.media3.exoplayer.audio.MediaCodecAudioRenderer
import androidx.media3.exoplayer.mediacodec.MediaCodecAdapter
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import java.nio.ByteBuffer

@UnstableApi
internal class KickfoxRenderers(context: Context) : DefaultRenderersFactory(context) {
  override fun buildAudioRenderers(
    context: Context, extensionRendererMode: Int, mediaCodecSelector: MediaCodecSelector,
    enableDecoderFallback: Boolean, audioSink: AudioSink, eventHandler: Handler,
    eventListener: AudioRendererEventListener, out: ArrayList<Renderer>
  ) {
    // Use the actual decoder output. A 24-bit FLAC may produce 16-bit PCM.
    val pcm = object : ForwardingAudioSink(audioSink) {
      var rate = 0
      var frameBytes = 0
      override fun configure(inputFormat: Format, specifiedBufferSize: Int, outputChannels: IntArray?) {
        super.configure(inputFormat, specifiedBufferSize, outputChannels)
        rate = inputFormat.sampleRate
        frameBytes = if (inputFormat.sampleMimeType == MimeTypes.AUDIO_RAW &&
          Util.isEncodingLinearPcm(inputFormat.pcmEncoding) && inputFormat.channelCount > 0)
          Util.getPcmFrameSize(inputFormat.pcmEncoding, inputFormat.channelCount) else 0
      }
    }
    out.add(object : MediaCodecAudioRenderer(
      context, codecAdapterFactory, mediaCodecSelector, enableDecoderFallback,
      eventHandler, eventListener, pcm
    ) {
      private var pending: ByteBuffer? = null

      override fun onPositionReset(positionUs: Long, joining: Boolean, sampleStreamIsResetToKeyFrame: Boolean) {
        pending = null
        super.onPositionReset(positionUs, joining, sampleStreamIsResetToKeyFrame)
      }

      override fun processOutputBuffer(
        positionUs: Long, elapsedRealtimeUs: Long, codec: MediaCodecAdapter?, buffer: ByteBuffer?,
        bufferIndex: Int, bufferFlags: Int, sampleCount: Int, bufferPresentationTimeUs: Long,
        isDecodeOnlyBuffer: Boolean, isLastBuffer: Boolean, format: Format
      ): Boolean {
        // The sink may consume only part of the buffer. Retry at its current
        // position with the same timestamp, never applying the trim twice.
        val overlap = isDecodeOnlyBuffer && codec != null && buffer != null &&
          format.sampleMimeType == MimeTypes.AUDIO_FLAC &&
          (buffer === pending || FlacSeek.trim(buffer, lastResetPositionUs - bufferPresentationTimeUs,
            pcm.rate, pcm.frameBytes))
        val consumed = super.processOutputBuffer(positionUs, elapsedRealtimeUs, codec, buffer,
          bufferIndex, bufferFlags, sampleCount, if (overlap) lastResetPositionUs else bufferPresentationTimeUs,
          isDecodeOnlyBuffer && !overlap, isLastBuffer, format)
        pending = if (overlap && !consumed) buffer else null
        return consumed
      }
    })
  }
}
