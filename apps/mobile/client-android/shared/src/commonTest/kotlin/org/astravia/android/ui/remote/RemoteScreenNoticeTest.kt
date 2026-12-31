package org.astravia.android.ui.remote

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import org.astravia.android.domain.remote.RemoteScreenState
import org.astravia.android.resources.Res
import org.astravia.android.resources.remote_control_not_allowed
import org.astravia.android.resources.remote_control_offline
import org.astravia.android.resources.remote_screen_permission_denied
import org.astravia.android.resources.remote_screen_unavailable
import org.astravia.android.resources.remote_screen_update_desktop

class RemoteScreenNoticeTest {
    private fun blocker(
        allowed: Boolean = true,
        online: Boolean = true,
        hasDesktop: Boolean = true,
        viewerUrlPresent: Boolean = true,
        desktopScreen: Boolean = true,
        screen: RemoteScreenState? = null,
    ) = remoteScreenBlocker(allowed, online, hasDesktop, viewerUrlPresent, desktopScreen, screen)

    @Test
    fun aDesktopTooOldToCaptureOnDemandAsksForAnUpdate() {
        assertEquals(RemoteScreenBlocker.UpdateDesktop, blocker(desktopScreen = false))
        assertEquals(Res.string.remote_screen_update_desktop, remoteScreenBlockerResource(RemoteScreenBlocker.UpdateDesktop))
    }

    @Test
    fun deniedAndUnavailableScreensEachSayWhy() {
        assertEquals(RemoteScreenBlocker.PermissionDenied, blocker(screen = RemoteScreenState.PermissionDenied))
        assertEquals(RemoteScreenBlocker.Unavailable, blocker(screen = RemoteScreenState.Unavailable))
        assertEquals(Res.string.remote_screen_permission_denied, remoteScreenBlockerResource(RemoteScreenBlocker.PermissionDenied))
        assertEquals(Res.string.remote_screen_unavailable, remoteScreenBlockerResource(RemoteScreenBlocker.Unavailable))
    }

    @Test
    fun notAllowedOfflineAndMissingRelayBlockBeforeTheScreenState() {
        assertEquals(RemoteScreenBlocker.NotAllowed, blocker(allowed = false, screen = RemoteScreenState.Unavailable))
        assertEquals(Res.string.remote_control_not_allowed, remoteScreenBlockerResource(RemoteScreenBlocker.NotAllowed))
        assertEquals(RemoteScreenBlocker.Offline, blocker(online = false, screen = RemoteScreenState.Unavailable))
        assertEquals(RemoteScreenBlocker.Offline, blocker(hasDesktop = false))
        assertEquals(RemoteScreenBlocker.Offline, blocker(viewerUrlPresent = false))
        assertEquals(Res.string.remote_control_offline, remoteScreenBlockerResource(RemoteScreenBlocker.Offline))
    }

    @Test
    fun streamingStoppedOrUnreportedScreenCanShow() {
        assertNull(blocker(screen = RemoteScreenState.Streaming))
        assertNull(blocker(screen = RemoteScreenState.Stopped))
        assertNull(blocker(screen = null))
    }
}
