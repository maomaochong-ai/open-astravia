package org.astravia.android.ui.work

import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * New Session's sky in astravia.com's pixel-art style: a few flat colours taken from the
 * site's snowfield painting, day and night, shaded into each other by a 4×4 Bayer matrix and
 * thinning out into the page the same way at the bottom while its cells fade, so it never
 * ends on a line. One pixel per painted cell.
 * The iPhone's `WelcomeSky` is the same drawing; change both together.
 */
object WelcomeSky {
    /** Side of one painted cell on screen, in dp: the site's 3px grain. */
    const val GRAIN = 3

    /** The order in which a 4×4 block of cells fills in. */
    private val bayer = intArrayOf(0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5)

    // Top of the sky to the horizon.
    private val night = intArrayOf(0x00091E, 0x000E29, 0x001338, 0x03204D, 0x0B2D63, 0x163F80)
    private val day = intArrayOf(0x92B5E7, 0xA2C0EA, 0xB4CDED, 0xC8D8EE, 0xDBDFE8, 0xEBE0D9)

    /**
     * ARGB pixels, not premultiplied, row by row from the top. [solid] is the share of the
     * height left whole, give or take the drift, before the sky starts to go.
     */
    fun pixels(columns: Int, rows: Int, dark: Boolean, solid: Double): IntArray {
        if (columns <= 0 || rows <= 0) return IntArray(0)
        val palette = if (dark) night else day
        // Everything that depends only on the column is worked out once, not per pixel:
        // the two sines and the glow's horizontal offset are the bulk of the drawing.
        val drift = DoubleArray(columns) {
            val x = (it + 0.5) / columns
            // The edge drifts up and down across the width; level rows would read as stripes.
            0.05 * sin(x * 7.5 + 0.6) + 0.03 * sin(x * 17 + 2)
        }
        val glowX = DoubleArray(columns) { (((it + 0.5) / columns) - 1) / 0.75 }
        val out = IntArray(columns * rows)
        for (row in 0 until rows) {
            val y = (row + 0.5) / rows
            val glowY = (y - 0.7) / 0.5
            val matrixRow = (row % 4) * 4
            val base = row * columns
            for (column in 0 until columns) {
                val threshold = (bayer[matrixRow + column % 4] + 0.5) / 16
                val gone = ((y + drift[column] * y - solid) / (0.96 - solid)).coerceIn(0.0, 1.0)
                // Cells leave in the matrix's order, each over half of the way: on or off at once,
                // the first gaps and the last cells would both draw a line.
                val left = (gone * 2 - (1 - threshold)).coerceIn(0.0, 1.0)
                val alpha = ((1 - left * left * (3 - 2 * left)) * 255).roundToInt()
                // The horizon glows from the right, as over the site's hill.
                val glow = (1 - hypot(glowX[column], glowY)).coerceAtLeast(0.0)
                val level = (y + glow * 0.3).coerceAtMost(1.0) * palette.lastIndex
                val step = level.toInt()
                val color = palette[(if (level - step > threshold) step + 1 else step).coerceAtMost(palette.lastIndex)]
                out[base + column] = (alpha shl 24) or color
            }
        }
        return out
    }
}
