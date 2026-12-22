package com.auroratv.av

import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

/** Dolby Vision in two layers played as its first (BaseLayer.kt). */
class BaseLayerTest {
  private fun dv(codecs: String) = Format.Builder().setSampleMimeType(MimeTypes.VIDEO_DOLBY_VISION).setCodecs(codecs).setWidth(3840).build()

  @Test
  fun twoLayers() {
    val f = BaseLayer.firstLayer(dv("dvhe.07.06")) { false }
    assertEquals(MimeTypes.VIDEO_H265, f.sampleMimeType)
    assertNull(f.codecs)
    assertEquals(3840, f.width)
  }

  @Test
  fun asItIs() {
    val both = dv("dvhe.07.06")
    assertSame("a box that decodes the two", both, BaseLayer.firstLayer(both) { true })
    for (c in listOf("dvhe.05.06", "dvh1.08.06", "dvav.09.05")) dv(c).let { assertSame(c, it, BaseLayer.firstLayer(it) { false }) }
    val hevc = Format.Builder().setSampleMimeType(MimeTypes.VIDEO_H265).setCodecs("hvc1.2.4.L153").build()
    assertSame(hevc, BaseLayer.firstLayer(hevc) { false })
  }
}
