package com.auroratv.av

import android.content.Context
import android.hardware.display.DisplayManager
import android.media.MediaCodecList
import android.net.Uri
import android.util.Log
import android.view.Display
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.datasource.DataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.ExtractorsFactory
import androidx.media3.extractor.ForwardingTrackOutput
import androidx.media3.extractor.TrackOutput
import com.brentvatne.common.api.Source
import com.brentvatne.exoplayer.RNVExoplayerPlugin
import com.brentvatne.react.ReactNativeVideoManager

/**
 * Dolby Vision as a UHD disc has it (profile 7) is a whole HDR10 picture with a second layer beside
 * it, and hardly any box decodes the two. ExoPlayer looks for a decoder of both or gives no picture
 * at all. Here such a film is called what its first layer is, HEVC in HDR10, unless this box decodes
 * the two and its screen shows Dolby Vision. (Profile 8 falls back to its HDR10 by ExoPlayer's own rule.)
 */
class BaseLayer(private val ctx: Context) : RNVExoplayerPlugin {
  private val decodesBoth by lazy {
    try {
      MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.any { info ->
        !info.isEncoder && !info.name.lowercase().endsWith(".secure") &&
            info.supportedTypes.any { it.equals(MimeTypes.VIDEO_DOLBY_VISION, true) } &&
            info.getCapabilitiesForType(MimeTypes.VIDEO_DOLBY_VISION).profileLevels.any { AvVocab.dvProfile(it.profile) == 7 }
      }
    } catch (_: Throwable) {
      false
    }
  }

  @Suppress("DEPRECATION")
  private fun showsDolbyVision(): Boolean = try {
    val screen = (ctx.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager).getDisplay(Display.DEFAULT_DISPLAY)
    screen?.hdrCapabilities?.supportedHdrTypes?.any { AvVocab.hdrName(it) == "dv" } == true
  } catch (_: Throwable) {
    false
  }

  fun install() {
    try {
      ReactNativeVideoManager.getInstance().registerPlugin(this)
    } catch (t: Throwable) {
      Log.w("AuroraAv", "could not register with react-native-video", t)
    }
  }

  override fun overrideMediaSourceFactory(source: Source, mediaSourceFactory: MediaSource.Factory, mediaDataSourceFactory: DataSource.Factory): MediaSource.Factory? {
    if (mediaSourceFactory !is ProgressiveMediaSource.Factory || source.uri?.scheme == "asset") return null
    return ProgressiveMediaSource.Factory(mediaDataSourceFactory, Readers(DefaultExtractorsFactory()) { decodesBoth && showsDolbyVision() })
  }

  override fun onInstanceCreated(id: String, player: ExoPlayer) {}
  override fun onInstanceRemoved(id: String, player: ExoPlayer) {}

  private class Readers(private val own: ExtractorsFactory, private val keepBoth: () -> Boolean) : ExtractorsFactory {
    override fun createExtractors(): Array<Extractor> = own.createExtractors().map { Reader(it, keepBoth) }.toTypedArray()
    override fun createExtractors(uri: Uri, headers: Map<String, List<String>>): Array<Extractor> =
        own.createExtractors(uri, headers).map { Reader(it, keepBoth) }.toTypedArray()
  }

  private class Reader(private val own: Extractor, private val keepBoth: () -> Boolean) : Extractor by own {
    // (interface defaults are not delegated by themselves)
    override fun getSniffFailureDetails() = own.sniffFailureDetails
    override fun getUnderlyingImplementation(): Extractor = own.underlyingImplementation
    override fun init(output: ExtractorOutput) = own.init(object : ExtractorOutput by output {
      override fun track(id: Int, type: Int): TrackOutput {
        val t = output.track(id, type)
        if (type != C.TRACK_TYPE_VIDEO) return t
        return object : ForwardingTrackOutput(t) {
          override fun format(format: Format) = super.format(firstLayer(format, keepBoth))
        }
      }
    })
  }

  companion object {
    private val TWO_LAYERS = Regex("^dv(he|h1)\\.0?7\\.")

    /** The format of a two-layer picture as its first layer alone; any other as it is. */
    fun firstLayer(f: Format, keepBoth: () -> Boolean): Format =
        if (f.sampleMimeType != MimeTypes.VIDEO_DOLBY_VISION || !isTwoLayers(f.codecs) || keepBoth()) f
        else f.buildUpon().setSampleMimeType(MimeTypes.VIDEO_H265).setCodecs(null).build()

    fun isTwoLayers(codecs: String?): Boolean = codecs != null && TWO_LAYERS.containsMatchIn(codecs)
  }
}
