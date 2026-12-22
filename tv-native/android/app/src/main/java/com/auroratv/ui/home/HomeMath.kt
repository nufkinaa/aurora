package com.auroratv.ui.home

/** Where Home's column goes on a focus change. The targets themselves are measured by src/homeLayout.ts. */
object HomeMath {
  /** [markerOf]: not one of the column's marked children. */
  const val NONE = -2

  /** [markerOf]: the hero block, the column's top. */
  const val TOP = -1

  // homeLayout.ts COL_TOP_ID, colRowId
  private const val TOP_ID = "aurora-col-top"
  private const val ROW_ID_PREFIX = "aurora-col-row-"

  /** The nativeID of a child of the column → TOP, the shelf's index, or NONE. */
  fun markerOf(nativeId: String?): Int {
    if (nativeId == null) return NONE
    if (nativeId == TOP_ID) return TOP
    if (!nativeId.startsWith(ROW_ID_PREFIX)) return NONE
    return nativeId.substring(ROW_ID_PREFIX.length).toIntOrNull()?.takeIf { it >= 0 } ?: NONE
  }

  /** The column's resting offset for `marker`; NaN (no slide) for an unmarked or not yet measured one (> 0). */
  fun targetFor(targets: DoubleArray, marker: Int): Double {
    if (marker == TOP) return 0.0
    if (marker < 0 || marker >= targets.size) return Double.NaN
    val t = targets[marker]
    return if (t > 0.0) Double.NaN else t
  }
}
