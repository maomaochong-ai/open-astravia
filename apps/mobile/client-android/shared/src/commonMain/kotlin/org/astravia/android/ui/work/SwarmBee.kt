package org.astravia.android.ui.work

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.astravia.android.domain.swarm.BeeFrame
import org.astravia.android.domain.swarm.BeeGlyph
import org.astravia.android.domain.swarm.BeePaintGroup
import org.astravia.android.domain.swarm.PixelBee
import org.astravia.android.domain.swarm.PixelSpan
import org.astravia.android.domain.swarm.SwarmMemberState

private fun rgb(value: Int): Color = Color(0xFF000000.toInt() or value)

/** The badge glyph colours: foreground for waiting, destructive for blocked, muted for idle and paused. */
data class BadgeInk(val waiting: Color, val blocked: Color, val muted: Color)

/**
 * A worker's pixel bee, static: the sprite's geometry from the shared data on a 20-unit square
 * (viewBox -1..19), no flapping or blinking. Decoration only: the row text carries the state.
 */
@Composable
fun PixelBeeView(
    state: SwarmMemberState,
    colorIndex: Int,
    dark: Boolean,
    surface: Color,
    ink: BadgeInk,
    modifier: Modifier = Modifier,
    size: Dp = 28.dp,
) {
    val look = remember(state) { PixelBee.look(state) }
    val geometry = PixelBee.worker
    val bee = rgb(if (look.retired) PixelBee.retiredColor else PixelBee.workerColor(colorIndex))
    val showBadge = size >= PixelBee.BADGE_MIN_SIZE_DP.dp
    val badgeSpans = remember(look.badge, showBadge) { if (showBadge) look.badge?.let { PixelBee.glyphSpans(it) }.orEmpty() else emptyList() }
    Canvas(modifier.size(size).graphicsLayer(alpha = look.alpha)) {
        val unit = this.size.width / 20f
        if (dark) {
            val rim = if (look.frame == BeeFrame.WingUp) geometry.rimUp else geometry.rimDown
            rim.forEach { fill(it, unit, Color.White.copy(alpha = 0.2f)) }
        }
        paint(if (look.frame == BeeFrame.WingUp) geometry.wingUp else geometry.wingDown, bee, unit)
        paint(geometry.body, bee, unit)
        val glyph = look.badge
        if (glyph != null && showBadge) {
            val box = unit * 6f
            val left = this.size.width - unit * 5f
            val top = -unit
            if (look.badgeBackdrop) drawRect(surface, Offset(left, top), Size(box, box))
            val cell = box / 7f
            val glyphColor =
                when (glyph) {
                    BeeGlyph.WaitA -> ink.waiting
                    BeeGlyph.Blocked -> ink.blocked
                    BeeGlyph.Idle, BeeGlyph.Paused -> ink.muted
                }
            badgeSpans.forEach { s ->
                drawRect(glyphColor, Offset(left + (s.x + 1) * cell, top + (s.y + 1) * cell), Size(s.width * cell, s.height * cell))
            }
        }
    }
}

private fun DrawScope.paint(groups: List<BeePaintGroup>, bee: Color, unit: Float) {
    for (group in groups) {
        val color = (group.fill?.let { rgb(PixelBee.parseColor(it)) } ?: bee).copy(alpha = group.opacity)
        group.spans.forEach { fill(it, unit, color) }
    }
}

private fun DrawScope.fill(span: PixelSpan, unit: Float, color: Color) {
    drawRect(color, Offset((span.x + 1) * unit, (span.y + 1) * unit), Size(span.width * unit, span.height * unit))
}
