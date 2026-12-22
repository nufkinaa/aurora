package com.auroratv.ui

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

  // the focus ring's fade, and the spring of a focused element's scale and lift
  val ringFrames by lazy { AuroraTiming.sample(num("ringMs"), ease::ease) }
  val focusSpring by lazy { SpringSpec.ofTensionAndFriction(num("focusTension"), num("focusFriction")) }

  // the slides: a shelf and Home's column on one spring; the rail and the billboard's cross-fade timed
  val slideSpring by lazy { SpringSpec.ofBouncinessAndSpeed(num("slideBounciness"), num("slideSpeed")) }
  val slideFrames by lazy { AuroraTiming.sample(num("slideMs"), ease::ease) }
  val heroFadeMs by lazy { json.getInt("heroFadeMs") }

  // the nav rail
  val railOpen by lazy { num("railOpen") }
  val railFeather by lazy { num("railFeather") }
  val railBody by lazy { json.getInt("railBody") }
  val railScrim by lazy { json.getInt("railScrim") }
  val railHueA by lazy { json.getInt("railHueA") }
  val railHueB by lazy { json.getInt("railHueB") }

  // a picture card
  val cardRadius by lazy { num("cardRadius").toFloat() }
  val cardBrighten by lazy { json.getInt("cardBrighten") }
  val cardTileFrom by lazy { json.getInt("cardTileFrom") }
  val cardTileTo by lazy { json.getInt("cardTileTo") }

  /** `color` at `alpha` (0 to 1). */
  fun fade(color: Int, alpha: Double): Int = (Math.round(alpha * 255).toInt() shl 24) or (color and 0xFFFFFF)
}
