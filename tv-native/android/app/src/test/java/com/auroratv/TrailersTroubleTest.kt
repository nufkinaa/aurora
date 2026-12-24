package com.auroratv

import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import org.junit.Assert.assertEquals
import org.junit.Test
import org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException
import org.schabi.newpipe.extractor.exceptions.GeographicRestrictionException
import org.schabi.newpipe.extractor.exceptions.ParsingException
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException
import org.schabi.newpipe.extractor.exceptions.SignInConfirmNotBotException

/** Whether a trailer failed for good, for now, or because this address is turned away (TrailersModule.kt). */
class TrailersTroubleTest {
  private fun code(e: Throwable) = troubleOf(e).first

  @Test fun theAddressIsTurnedAway() {
    assertEquals("blocked", code(ReCaptchaException("turned away (403)", "https://youtubei.googleapis.com/x")))
    assertEquals("blocked", code(SignInConfirmNotBotException("YouTube probably temporarily blocked this IP")))
    // said of any video, to an address that asked too often
    assertEquals("blocked", code(ContentNotAvailableException("Got error ERROR: \"This content isn't available, try again later.\"")))
    assertEquals("blocked", code(IOException("HTTP 429")))
  }

  @Test fun theVideoIsNotThere() {
    assertEquals("unavailable", code(ContentNotAvailableException("Got error ERROR: \"Video unavailable\"")))
    assertEquals("unavailable", code(GeographicRestrictionException("This video is not available in client's country.")))
  }

  @Test fun theLineOrTheExtractor() {
    assertEquals("timeout", code(SocketTimeoutException("timeout")))
    assertEquals("network", code(UnknownHostException("youtubei.googleapis.com")))
    assertEquals("parse", code(ParsingException("Could not parse")))
  }
}
