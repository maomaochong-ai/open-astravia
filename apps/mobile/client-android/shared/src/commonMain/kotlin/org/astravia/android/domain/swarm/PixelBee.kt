package org.astravia.android.domain.swarm

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/*
 * The swarm's pixel bee, ported from packages/theme-ui/src/swarm/pixel-bee-data.ts: the same
 * sprite data (PixelBeeSprites.kt, never edited) cut into the same paint groups. Drawing it is
 * the UI's job; everything that decides which pixels go where lives here.
 */

/** One run of pixels on the 18x18 grid. */
data class PixelSpan(val x: Int, val y: Int, val width: Int, val height: Int)

/** Pixels of one layer; `fill` null is the bee's own colour, otherwise an `#RRGGBB` colour. */
data class BeePaintGroup(val layer: String, val fill: String?, val opacity: Float, val spans: List<PixelSpan>)

class BeeGeometry(
    /** Wing raised (frame A). */
    val wingUp: List<BeePaintGroup>,
    /** Wing folded flat (frame B). */
    val wingDown: List<BeePaintGroup>,
    val body: List<BeePaintGroup>,
    /** One-pixel outline around the bee with each wing frame; drawn on dark themes only. */
    val rimUp: List<PixelSpan>,
    val rimDown: List<PixelSpan>,
)

enum class BeeGlyph(val key: String) { WaitA("waitA"), Blocked("blocked"), Idle("idle"), Paused("paused") }

enum class BeeFrame { WingUp, WingDown }

/** What one member's bee looks like, from its state. */
data class BeeLook(
    val frame: BeeFrame,
    val alpha: Float,
    val retired: Boolean,
    val badge: BeeGlyph?,
    /** The badge sits on a square of the surface colour; idle's does not. */
    val badgeBackdrop: Boolean,
)

@Serializable
private class SpriteColors(val coordinator: String, val retired: String, val palette: List<String>)

@Serializable
private class SpritePaint(val layer: String, val fill: String, val opacity: Float)

@Serializable
private class SpriteWingRegion(val minX: Int, val maxY: Int)

@Serializable
private class SpriteData(
    val grid: Int,
    val colors: SpriteColors,
    val paint: List<SpritePaint>,
    val wingRegion: Map<String, SpriteWingRegion>,
    val sprites: Map<String, Map<String, List<List<Int>>>>,
    val wingDown: Map<String, Map<String, List<List<Int>>>>,
    val glyphs: Map<String, List<String>>,
)

object PixelBee {
    /** The badge is unreadable below this size; the row text carries the state. */
    const val BADGE_MIN_SIZE_DP = 24

    private val data = Json { ignoreUnknownKeys = true }.decodeFromString(SpriteData.serializer(), PIXEL_BEE_SPRITES_JSON)

    val grid: Int = data.grid

    /** Worker colours, `0xRRGGBB`, in dispatch order. */
    val palette: List<Int> = data.colors.palette.map(::parseColor)

    val retiredColor: Int = parseColor(data.colors.retired)

    fun workerColor(colorIndex: Int): Int = palette[((colorIndex % palette.size) + palette.size) % palette.size]

    /** The worker bee; the coordinator is not drawn on the phone. */
    val worker: BeeGeometry by lazy { build("worker") }

    /** Glyph pixels are fixed per glyph; built once and reused on every draw of every bee. */
    private val glyphCache: Map<BeeGlyph, List<PixelSpan>> by lazy {
        BeeGlyph.entries.associateWith { glyph ->
            data.glyphs.getValue(glyph.key).flatMapIndexed { y, row -> row.mapIndexedNotNull { x, cell -> if (cell == '#') PixelSpan(x, y, 1, 1) else null } }
        }
    }

    fun glyphSpans(glyph: BeeGlyph): List<PixelSpan> = glyphCache.getValue(glyph)

    fun look(state: SwarmMemberState): BeeLook {
        val frame = if (state == SwarmMemberState.Idle || state == SwarmMemberState.Paused) BeeFrame.WingDown else BeeFrame.WingUp
        val badge =
            when (state) {
                is SwarmMemberState.WaitingCommand, is SwarmMemberState.WaitingBrowser -> BeeGlyph.WaitA
                is SwarmMemberState.SyncConflict, SwarmMemberState.RequestFailed -> BeeGlyph.Blocked
                SwarmMemberState.Paused -> BeeGlyph.Paused
                SwarmMemberState.Idle -> BeeGlyph.Idle
                else -> null
            }
        return BeeLook(
            frame = frame,
            alpha = when (state) {
                SwarmMemberState.Queued -> 0.38f
                SwarmMemberState.Retired -> 0.55f
                else -> 1f
            },
            retired = state == SwarmMemberState.Retired,
            badge = badge,
            badgeBackdrop = badge != null && badge != BeeGlyph.Idle,
        )
    }

    private fun spans(layers: Map<String, List<List<Int>>>, pick: (PixelSpan) -> Boolean = { true }): Map<String, List<PixelSpan>> =
        layers.mapValues { (_, list) -> list.map { PixelSpan(it[0], it[1], it[2], it[3]) }.filter(pick) }

    private fun groups(layers: Map<String, List<PixelSpan>>): List<BeePaintGroup> =
        data.paint.mapNotNull { paint ->
            val picked = layers[paint.layer].orEmpty()
            if (picked.isEmpty()) null else BeePaintGroup(paint.layer, paint.fill.takeIf { it != "body" }, paint.opacity, picked)
        }

    private fun build(kind: String): BeeGeometry {
        val region = data.wingRegion.getValue(kind)
        val isWing = { span: PixelSpan -> span.x >= region.minX && span.y <= region.maxY }
        val sprite = spans(data.sprites.getValue(kind))
        val down = spans(data.wingDown.getValue(kind))
        val wingUp = sprite.mapValues { (_, list) -> list.filter(isWing) }
        val body = sprite.mapValues { (_, list) -> list.filterNot(isWing) }
        val bodySpans = body.values.flatten()
        return BeeGeometry(
            wingUp = groups(wingUp),
            wingDown = groups(down),
            body = groups(body),
            rimUp = rim(bodySpans + wingUp.values.flatten()),
            rimDown = rim(bodySpans + down.values.flatten()),
        )
    }

    /** Every empty pixel that touches the bee (8-neighbourhood). */
    private fun rim(spans: List<PixelSpan>): List<PixelSpan> {
        val on = HashSet<Long>()
        for (s in spans) for (i in 0 until s.width) for (j in 0 until s.height) on += key(s.x + i, s.y + j)
        val out = ArrayList<PixelSpan>()
        for (y in -1..data.grid) for (x in -1..data.grid) {
            if (key(x, y) in on) continue
            val touches = (-1..1).any { dx -> (-1..1).any { dy -> key(x + dx, y + dy) in on } }
            if (touches) out += PixelSpan(x, y, 1, 1)
        }
        return out
    }

    private fun key(x: Int, y: Int): Long = (x + 8).toLong() * 1000 + (y + 8)

    fun parseColor(hex: String): Int = hex.removePrefix("#").toInt(16)
}
