package com.auroratv

import android.annotation.SuppressLint
import android.app.PictureInPictureUiState
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import androidx.annotation.RequiresApi
import androidx.core.view.children
import com.auroratv.phone.NightDrawable
import com.auroratv.phone.PhoneModule
import com.auroratv.phone.PhoneUpdaterModule
import com.facebook.react.R as ReactR
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.views.view.setEdgeToEdgeFeatureFlagOn

/**
 * The phone app's one activity. The TV's MainActivity carries the
 * remote's key gates, the phone-remote key injection and the display-change reload; none of that
 * belongs on a phone, so the phone build declares this one instead (src/phone/AndroidManifest.xml).
 *
 *  - EDGE TO EDGE on every Android version: the app draws under the status and navigation bars
 *    and keeps its content clear of them with the safe-area insets (Android 15+ enforces this
 *    anyway; older phones now look the same).
 *  - PICTURE-IN-PICTURE: while a film plays the player says so (PhoneModule.setPip) and leaving
 *    the app — Home, the gesture, the recents button — shrinks it into a window instead of
 *    stopping it. Android 12+ does it by itself (auto-enter, smooth); older versions from
 *    onUserLeaveHint. The app goes on running in there (see small()).
 *  - Predictive back: android:enableOnBackInvokedCallback in the manifest; ReactActivity already
 *    takes Back through the OnBackPressedDispatcher.
 */
class PhoneActivity : ReactActivity() {

  override fun getMainComponentName(): String = "AuroraPhone"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      object : DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled) {
        override fun onPause() {
          if (!small()) super.onPause()
        }
      }

  /**
   * No page of the app is on the screen: React has not drawn one yet, or it is the one that waits for
   * the server and says so itself (PhoneApp.tsx `Loading`).
   */
  private fun empty(): Boolean {
    val app = findViewById<ViewGroup>(android.R.id.content)?.getChildAt(0) as? ViewGroup
    val pages = app?.getChildAt(0) as? ViewGroup ?: return true
    return pages.childCount == 0 || pages.children.any { it.getTag(ReactR.id.view_tag_native_id) == WAITING }
  }

  /**
   * In the small window. Android calls an activity there paused, though it is on the screen, and
   * React Native told of that pause draws nothing more and stops every timer: the next episode never
   * came, a pause by the others in a party was not followed, the place was not kept. So it is told
   * only when the window is really gone (onStop).
   */
  private fun small() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode

  /** Running again, for the small window (Android resumes nothing there). No change when it runs. */
  private fun run() {
    try {
      reactHost?.onHostResume(this, this)
    } catch (_: Throwable) {}
  }

  /**
   * A clean slate, never Android's saved state — the same react-native-screens crash the TV's
   * MainActivity documents (a recreated activity restoring ScreenStackFragment with no React
   * context behind it).
   */
  override fun onCreate(savedInstanceState: Bundle?) {
    setEdgeToEdgeFeatureFlagOn()
    super.onCreate(null)
    val night = NightDrawable(resources)
    night.bare = true
    window.setBackgroundDrawable(night)
    window.decorView.viewTreeObserver.addOnPreDrawListener {
      night.bare = empty()
      true
    }
    PhoneModule.attach(this)
    // opened by the installer's answer (the update went through: this is the new version)
    if (PhoneUpdaterModule.onStatusIntent(this, intent)) return
    // A link that starts a NEW screen while the app itself is still alive — Back closed the
    // screen, then a TV's QR was scanned (measured: the app came up on Home and the link was
    // lost): React Native only reads a starting link once per run, so it is handed over as a
    // link that arrived (Linking's 'url'; phone/links.ts holds it until the screens are up).
    // On a cold start there is no React context yet, and the link is the initial one as always.
    if (intent?.data != null) {
      try {
        reactHost?.let { h -> if (h.currentReactContext != null) h.onNewIntent(intent) }
      } catch (_: Throwable) {}
    }
  }

  override fun onNewIntent(intent: Intent) {
    // the installer's answer to the in-app update (PhoneUpdaterModule.install): its question to
    // open, or how it ended — not a link, so the screen's own intent stays what it was
    if (PhoneUpdaterModule.onStatusIntent(this, intent)) return
    super.onNewIntent(intent)
    setIntent(intent)
  }

  /** Before Android 12 there is no auto-enter: going Home while a film plays enters it here. */
  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    PhoneModule.onUserLeaveHint(this)
  }

  /**
   * Not handed on: the player's library would take its picture out of the page and hide the page, and
   * the next film, made in the page, would never be seen. The page itself is only the film in there.
   */
  @SuppressLint("MissingSuperCall")
  override fun onPictureInPictureModeChanged(inPip: Boolean, newConfig: Configuration) {
    if (inPip) run()
    PhoneModule.onPipChanged(inPip)
  }

  /**
   * The player's library sends the app away with every film that goes while the window is small: it
   * would close between two episodes. It stays for the next one, and closes when none is left.
   */
  override fun moveTaskToBack(nonRoot: Boolean): Boolean {
    if (!small()) return super.moveTaskToBack(nonRoot)
    window.decorView.postDelayed({
      if (small() && !PhoneModule.hasFilm()) super.moveTaskToBack(nonRoot)
    }, BETWEEN_MS)
    return true
  }

  /** On its way into the small window (Android 15+): the buttons are gone before it is small. */
  @RequiresApi(35)
  override fun onPictureInPictureUiStateChanged(state: PictureInPictureUiState) {
    super.onPictureInPictureUiStateChanged(state)
    if (state.isTransitioningToPip) PhoneModule.onPipChanged(true)
  }

  /**
   * Off the screen altogether: the phone locked, another app in front, the small window closed. From
   * the small window this is where React Native hears of it, and whatever plays with it (it stops on
   * the host's pause). A phone locked over the small window still has one, and what plays does not stop
   * by itself for that: the page is told first, and has a moment to stop it.
   */
  override fun onStop() {
    super.onStop()
    PhoneModule.onAway()
    if (small()) window.decorView.postDelayed(rest, STOPS_MS) else rest.run()
  }

  private val rest = Runnable {
    try {
      reactHost?.onHostPause(this)
    } catch (_: Throwable) {}
  }

  /** On the screen again; for the small window, when the phone wakes, the only word there is. */
  override fun onStart() {
    super.onStart()
    window.decorView.removeCallbacks(rest)
    if (small()) run()
    PhoneModule.onSeen()
  }

  override fun onDestroy() {
    window.decorView.removeCallbacks(rest)
    PhoneModule.detach(this)
    super.onDestroy()
  }

  private companion object {
    const val STOPS_MS = 600L
    const val BETWEEN_MS = 400L
    const val WAITING = "waiting"
  }
}
