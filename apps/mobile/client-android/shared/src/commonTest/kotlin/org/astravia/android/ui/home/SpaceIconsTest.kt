package org.astravia.android.ui.home

import org.astravia.android.domain.remote.RemoteSpaceIcon
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertSame

class SpaceIconsTest {
    /** The desktop's `SPACE_ICONS` keys, `apps/desktop/src/renderer/shared/store/spaces.ts`. */
    private val desktopNames =
        listOf(
            "folder", "code", "star", "book", "rocket", "case", "cup", "gamepad", "music", "pen", "palette", "camera", "video", "globe", "idea",
            "heart", "cart", "chart", "growth", "notebook", "document", "layers", "chip", "planet", "cloud", "bolt", "leaf", "shop", "gallery",
            "bookmark", "clipboard", "checklist", "target", "medal", "testTube", "server", "moon", "sun", "confetti", "key", "lock", "mapPin",
            "routing", "shield", "chat", "wallet", "basketball", "football", "buildings", "bed", "paw", "snowflake", "crown", "atom", "user",
            "team", "compass", "flag", "telescope", "satellite", "home",
        )

    @Test
    fun everyDesktopIconHasAMaterialIcon() {
        assertEquals(desktopNames.toSet(), SpaceIcons.byName.keys, "the table covers the desktop's icons and nothing else")
    }

    @Test
    fun anUnknownNameShowsAFolder() {
        assertSame(SpaceIcons.folder, SpaceIcons.vector(RemoteSpaceIcon("solar", "from-the-future")))
        assertNotNull(SpaceIcons.vector(RemoteSpaceIcon("solar", "rocket")))
    }

    @Test
    fun anEmojiIsTextNotAnIcon() {
        assertNull(SpaceIcons.vector(RemoteSpaceIcon("emoji", "🎮")))
    }
}
