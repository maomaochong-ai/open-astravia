package org.astravia.android.domain.swarm

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

class PixelBeeTest {
    private fun cells(spans: List<PixelSpan>): Set<Pair<Int, Int>> = spans.flatMap { s -> (0 until s.width).flatMap { i -> (0 until s.height).map { j -> s.x + i to s.y + j } } }.toSet()

    private val root = Json.parseToJsonElement(PIXEL_BEE_SPRITES_JSON).jsonObject
    private val workerSprite = root.getValue("sprites").jsonObject.getValue("worker").jsonObject
    private val workerWingDown = root.getValue("wingDown").jsonObject.getValue("worker").jsonObject

    private fun total(layers: Map<String, kotlinx.serialization.json.JsonElement>): Int = layers.values.sumOf { (it as JsonArray).size }

    @Test
    fun raisedWingAndBodyTogetherAreTheWholeSprite() {
        val g = PixelBee.worker
        assertEquals(total(workerSprite), g.wingUp.sumOf { it.spans.size } + g.body.sumOf { it.spans.size })
        assertEquals(total(workerWingDown), g.wingDown.sumOf { it.spans.size }, "the folded wing replaces the raised one")
    }

    @Test
    fun wingSplitFollowsTheWingRegion() {
        val region = root.getValue("wingRegion").jsonObject.getValue("worker").jsonObject
        val minX = region.getValue("minX").toString().toInt()
        val maxY = region.getValue("maxY").toString().toInt()
        val g = PixelBee.worker
        assertTrue(g.wingUp.flatMap { it.spans }.all { it.x >= minX && it.y <= maxY })
        assertTrue(g.body.flatMap { it.spans }.none { it.x >= minX && it.y <= maxY })
    }

    @Test
    fun paintGroupsFollowTheLayerOrderAndTheBodyColourIsNull() {
        val g = PixelBee.worker
        val order = root.getValue("paint").jsonArray.map { it.jsonObject.getValue("layer").toString().trim('"') }
        assertEquals(g.body.map { it.layer }, order.filter { layer -> layer in g.body.map { it.layer } })
        assertNull(g.body.first { it.layer == "base" }.fill)
        assertEquals("#FFFFFF", g.body.first { it.layer == "wingLight" || it.layer == "light" }.fill)
    }

    @Test
    fun rimTouchesTheBeeWithoutOverlappingIt() {
        val g = PixelBee.worker
        val up = cells(g.wingUp.flatMap { it.spans } + g.body.flatMap { it.spans })
        val down = cells(g.wingDown.flatMap { it.spans } + g.body.flatMap { it.spans })
        val rimUp = cells(g.rimUp)
        val rimDown = cells(g.rimDown)
        assertTrue(rimUp.isNotEmpty() && rimDown.isNotEmpty())
        assertTrue((rimUp intersect up).isEmpty())
        assertTrue((rimDown intersect down).isEmpty())
        assertTrue(rimUp.all { (x, y) -> (-1..1).any { dx -> (-1..1).any { dy -> (x + dx to y + dy) in up } } })
    }

    @Test
    fun paletteHasSixteenDistinctColoursStartingWithPink() {
        assertEquals(16, PixelBee.palette.size)
        assertEquals(16, PixelBee.palette.toSet().size)
        assertEquals(0xEC3B62, PixelBee.workerColor(0))
        assertEquals(PixelBee.workerColor(0), PixelBee.workerColor(16))
        assertEquals(PixelBee.workerColor(15), PixelBee.workerColor(-1))
        assertEquals(0x8A8F98, PixelBee.retiredColor)
        assertFalse(PixelBee.palette.contains(0xF5B82E), "the coordinator's gold is never a worker colour")
    }

    @Test
    fun glyphsAreSevenBySevenFriendly() {
        BeeGlyph.entries.forEach { glyph ->
            val spans = PixelBee.glyphSpans(glyph)
            assertTrue(spans.isNotEmpty())
            assertTrue(spans.all { it.x in 0..4 && it.y in 0..4 })
        }
    }

    @Test
    fun lookFollowsTheState() {
        assertEquals(BeeFrame.WingUp, PixelBee.look(SwarmMemberState.Working()).frame)
        assertEquals(BeeFrame.WingUp, PixelBee.look(SwarmMemberState.Queued).frame)
        assertEquals(BeeFrame.WingDown, PixelBee.look(SwarmMemberState.Idle).frame)
        assertEquals(BeeFrame.WingDown, PixelBee.look(SwarmMemberState.Paused).frame)
        assertEquals(0.38f, PixelBee.look(SwarmMemberState.Queued).alpha)
        assertEquals(0.55f, PixelBee.look(SwarmMemberState.Retired).alpha)
        assertTrue(PixelBee.look(SwarmMemberState.Retired).retired)
        assertEquals(1f, PixelBee.look(SwarmMemberState.Working()).alpha)

        assertNull(PixelBee.look(SwarmMemberState.Working()).badge)
        assertNull(PixelBee.look(SwarmMemberState.Queued).badge)
        assertNull(PixelBee.look(SwarmMemberState.Retired).badge)
        assertEquals(BeeGlyph.WaitA, PixelBee.look(SwarmMemberState.WaitingBrowser(null)).badge)
        assertEquals(BeeGlyph.Blocked, PixelBee.look(SwarmMemberState.SyncConflict(1)).badge)
        assertEquals(BeeGlyph.Blocked, PixelBee.look(SwarmMemberState.RequestFailed).badge)
        assertEquals(BeeGlyph.Paused, PixelBee.look(SwarmMemberState.Paused).badge)
        val idle = PixelBee.look(SwarmMemberState.Idle)
        assertNotNull(idle.badge)
        assertFalse(idle.badgeBackdrop, "idle's badge has no backdrop")
        assertTrue(PixelBee.look(SwarmMemberState.Paused).badgeBackdrop)
        assertTrue(PixelBee.look(SwarmMemberState.WaitingCommand("x", 0)).badgeBackdrop)
    }
}
