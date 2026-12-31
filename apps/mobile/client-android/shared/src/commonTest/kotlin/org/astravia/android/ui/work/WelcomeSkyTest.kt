package org.astravia.android.ui.work

import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class WelcomeSkyTest {
    private val columns = 128
    private val rows = 160

    @Test
    fun staysWholeThenFadesIntoThePageWithoutALine() {
        for (dark in listOf(true, false)) {
            val alpha = WelcomeSky.pixels(columns, rows, dark, solid = 0.5).map { it ushr 24 }
            assertEquals(columns * rows, alpha.size)
            assertTrue(alpha.take(rows * 2 / 5 * columns).all { it == 255 }, "whole at the top")
            assertTrue(alpha.takeLast(columns).all { it == 0 }, "gone at the bottom")
            // A cell and the one below it in the matrix never differ much.
            val steps = (0 until (rows - 4) * columns).maxOf { abs(alpha[it] - alpha[it + 4 * columns]) }
            assertTrue(steps < 80, "a step of $steps would draw a line")
        }
    }

    @Test
    fun opensOnTheSitesSkyColours() {
        assertEquals(0xFF00091E.toInt(), WelcomeSky.pixels(columns, rows, dark = true, solid = 0.5).first())
        assertEquals(0xFF92B5E7.toInt(), WelcomeSky.pixels(columns, rows, dark = false, solid = 0.5).first())
        assertTrue(WelcomeSky.pixels(0, rows, dark = true, solid = 0.5).isEmpty())
    }
}
