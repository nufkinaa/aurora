package com.auroratv.ui

import android.content.Context
import android.graphics.Typeface
import android.os.Build
import androidx.core.content.res.ResourcesCompat
import com.auroratv.R
import com.auroratv.ui.anim.AuroraTiming
import com.auroratv.ui.anim.Bezier
import com.auroratv.ui.anim.SpringSpec
import org.json.JSONObject

/**
 * src/theme.ts for the views drawn natively: src/nativeUi.ts hands it over when it loads, before any
 * of them can mount. Colours arrive as Android colour ints, sizes in dp, times in ms.
 */
object UiTheme {
  @Volatile private lateinit var json: JSONObject

  fun set(text: String) {
    json = JSONObject(text)
  }

  private fun num(key: String) = json.getDouble(key)

  private val ease by lazy {
    val c = json.getJSONArray("ease")
    Bezier(c.getDouble(0), c.getDouble(1), c.getDouble(2), c.getDouble(3))
  }

  // the focus ring's fade, and the spring of a focused element's scale
  val ringFrames by lazy { AuroraTiming.sample(num("ringMs"), ease::ease) }
  val focusSpring by lazy { SpringSpec.ofTensionAndFriction(num("focusTension"), num("focusFriction")) }
  val focusScale by lazy { num("focusScale") }
  val ringWidth by lazy { num("ringWidth") }
  val ringColor by lazy { json.getInt("ringColor") }
  /** What the gap of a `light` element shows: the page behind it. */
  val page by lazy { json.getInt("page") }

  // OK is felt at once: the element goes down under the press and comes back when it is let go
  val pressFrames by lazy { AuroraTiming.sample(80.0, ease::ease) }
  val releaseFrames by lazy { AuroraTiming.sample(200.0, ease::ease) }

  // the slides: a shelf and Home's column on one spring; the rail and the horizon's light timed
  val slideSpring by lazy { SpringSpec.ofBouncinessAndSpeed(num("slideBounciness"), num("slideSpeed")) }
  val slideFrames by lazy { AuroraTiming.sample(num("slideMs"), ease::ease) }
  val horizonFrames by lazy { AuroraTiming.sample(num("horizonMs"), ease::ease) }

  // the light along a title, start to end
  val track by lazy { json.getJSONArray("track").let { a -> IntArray(a.length()) { a.getInt(it) } } }
  val trackStops by lazy { json.getJSONArray("trackStops").let { a -> FloatArray(a.length()) { a.getDouble(it).toFloat() } } }

  // the nav rail
  val railOpen by lazy { num("railOpen") }
  val railFeather by lazy { num("railFeather") }
  val railBody by lazy { json.getInt("railBody") }
  val railScrim by lazy { json.getInt("railScrim") }
  val railHueA by lazy { json.getInt("railHueA") }
  val railHueB by lazy { json.getInt("railHueB") }

  // words drawn natively
  val ink by lazy { json.getInt("ink") }
  val inkDim by lazy { json.getInt("inkDim") }
  val accent by lazy { json.getInt("accent") }
  private val faces = HashMap<Int, Typeface>()
  private var family: Typeface? = null

  /** The app's typeface (res/font/aurora.xml), read once, before any view. */
  fun letters(context: Context): Typeface? =
      family ?: ResourcesCompat.getFont(context, R.font.aurora).also { family = it }

  /** The app's typeface at this weight. UI thread. */
  fun face(weight: Int): Typeface = faces.getOrPut(weight) {
    val own = family ?: Typeface.DEFAULT
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) Typeface.create(own, weight, false)
    else Typeface.create(own, if (weight >= 600) Typeface.BOLD else Typeface.NORMAL)
  }

  // a picture card
  val cardRadius by lazy { num("cardRadius").toFloat() }
  val cardRim by lazy { json.getInt("cardRim") }
  val cardTileFrom by lazy { json.getInt("cardTileFrom") }
  val cardTileTo by lazy { json.getInt("cardTileTo") }

  /** `color` at `alpha` (0 to 1). */
  fun fade(color: Int, alpha: Double): Int = (Math.round(alpha * 255).toInt() shl 24) or (color and 0xFFFFFF)
}
