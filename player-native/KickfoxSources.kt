package expo.modules.audio

import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.source.MediaPeriod
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.SampleStream
import androidx.media3.exoplayer.source.WrappingMediaSource
import androidx.media3.exoplayer.trackselection.ExoTrackSelection
import androidx.media3.exoplayer.upstream.Allocator

// Media3's all-sync FLAC queue chooses the first packet starting at or
// after a seek. Ask for one block of preroll on both cached and disk seeks.
// Keep the original position on the player clock and let the renderer trim.
@UnstableApi
internal class KickfoxSources(private val delegate: MediaSource.Factory) : MediaSource.Factory by delegate {
  override fun createMediaSource(mediaItem: MediaItem): MediaSource {
    val source = delegate.createMediaSource(mediaItem)
    val uri = mediaItem.localConfiguration?.uri ?: return source
    if (uri.scheme != "file" || uri.lastPathSegment?.endsWith(".flac", true) != true) return source
    return object : WrappingMediaSource(source) {
      override fun createPeriod(id: MediaSource.MediaPeriodId, allocator: Allocator, startPositionUs: Long) =
        FlacPeriod(super.createPeriod(id, allocator, startPositionUs))

      override fun releasePeriod(mediaPeriod: MediaPeriod) =
        super.releasePeriod((mediaPeriod as FlacPeriod).child)
    }
  }
}

@UnstableApi
private class FlacPeriod(val child: MediaPeriod) : MediaPeriod by child, MediaPeriod.Callback {
  private lateinit var callback: MediaPeriod.Callback
  private var prerollUs = 0L

  override fun prepare(callback: MediaPeriod.Callback, positionUs: Long) {
    this.callback = callback
    child.prepare(this, positionUs)
  }

  override fun onPrepared(mediaPeriod: MediaPeriod) = callback.onPrepared(this)
  override fun onContinueLoadingRequested(source: MediaPeriod) = callback.onContinueLoadingRequested(this)

  override fun selectTracks(
    selections: Array<out ExoTrackSelection?>, mayRetainStreamFlags: BooleanArray,
    streams: Array<out SampleStream?>, streamResetFlags: BooleanArray, positionUs: Long
  ): Long {
    val format = selections.firstOrNull { it?.selectedFormat?.sampleMimeType == MimeTypes.AUDIO_FLAC }?.selectedFormat
    prerollUs = format?.let { FlacSeek.prerollUs(it.initializationData.firstOrNull(), it.sampleRate) } ?: 0
    val start = (positionUs - prerollUs).coerceAtLeast(0)
    val actual = child.selectTracks(selections, mayRetainStreamFlags, streams, streamResetFlags, start)
    return if (actual == start) positionUs else actual
  }

  override fun seekToUs(positionUs: Long): Long {
    val start = (positionUs - prerollUs).coerceAtLeast(0)
    val actual = child.seekToUs(start)
    return if (actual == start) positionUs else actual
  }
}
