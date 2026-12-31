package org.astravia.android.ui.remote

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import org.astravia.android.domain.remote.RemoteInputState
import org.astravia.android.resources.Res
import org.astravia.android.resources.remote_input_permission_denied
import org.astravia.android.resources.remote_input_unsupported

class RemoteInputNoticeTest {
    @Test
    fun unsupportedInputIsViewOnlyWithItsOwnNotice() {
        assertEquals(Res.string.remote_input_unsupported, remoteInputNotice(RemoteInputState.Unsupported))
        assertEquals(Res.string.remote_input_permission_denied, remoteInputNotice(RemoteInputState.PermissionDenied))
    }

    @Test
    fun readyOrUnreportedInputStaysInteractive() {
        assertNull(remoteInputNotice(RemoteInputState.Ready))
        assertNull(remoteInputNotice(null))
    }
}
