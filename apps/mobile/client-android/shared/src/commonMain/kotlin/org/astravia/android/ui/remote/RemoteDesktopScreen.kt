package org.astravia.android.ui.remote

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.Keyboard
import androidx.compose.material.icons.outlined.LaptopChromebook
import androidx.compose.material.icons.outlined.ScreenRotation
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.jetbrains.compose.resources.StringResource
import org.jetbrains.compose.resources.stringResource
import org.astravia.android.domain.remote.RemoteInputState
import org.astravia.android.domain.remote.RemoteScreenState
import org.astravia.android.domain.remote.link.LinkIndicator
import org.astravia.android.domain.work.MirrorState
import org.astravia.android.resources.Res
import org.astravia.android.resources.close
import org.astravia.android.resources.remote_control
import org.astravia.android.resources.remote_control_hint
import org.astravia.android.resources.remote_control_not_allowed
import org.astravia.android.resources.remote_control_offline
import org.astravia.android.resources.remote_input_permission_denied
import org.astravia.android.resources.remote_input_unsupported
import org.astravia.android.resources.remote_keyboard
import org.astravia.android.resources.remote_keyboard_hint
import org.astravia.android.resources.remote_rotate
import org.astravia.android.resources.remote_screen_permission_denied
import org.astravia.android.resources.remote_screen_unavailable
import org.astravia.android.resources.remote_screen_update_desktop
import org.astravia.android.ui.design.GlassCircleButton
import org.astravia.android.ui.theme.LightSystemBarIcons
import org.astravia.android.ui.work.describe
import org.astravia.android.ui.work.linkDetail

/**
 * The paired computer's screen, full size on black, used as the desktop's mouse (see
 * [RemoteDesktopSurface]); the controls bring up the keyboard to type on the desktop and
 * turn the phone to landscape for a larger picture. The title names the computer and how
 * the phone reaches it; while the computer is offline the page says so instead of showing
 * a stale picture. In landscape the controls move to the sides so the picture keeps the
 * full height. The desktop captures only while this page is open ([onScreenOpen]), and
 * says when macOS keeps it from showing its screen or taking taps (ADR-0140).
 */
@Composable
fun RemoteDesktopScreen(state: MirrorState, viewerUrl: String?, onClose: () -> Unit, onScreenOpen: (Boolean) -> Unit = {}) {
    DisposableEffect(Unit) {
        onScreenOpen(true)
        onDispose { onScreenOpen(false) }
    }
    var keyboardOpen by remember { mutableStateOf(false) }
    // Kept across the rotation it causes, which rebuilds the activity.
    var landscape by rememberSaveable { mutableStateOf(false) }
    LightSystemBarIcons()
    LandscapeWhile(landscape)
    // Why there is no picture, most fundamental first; null when it should show. Mirrors the
    // iPhone's blocker order, including desktops too old for on-demand screen capture.
    val blocker =
        remoteScreenBlocker(
            allowed = state.link.desktop?.desktopControl != false,
            online = state.online,
            hasDesktop = state.link.desktop != null,
            viewerUrlPresent = viewerUrl != null,
            desktopScreen = state.link.desktop?.screen == true,
            screen = state.screen?.screen,
        )
    // Accessibility denied or input unsupported (a desktop without an input backend) both
    // leave the picture readable but taps and keys nowhere to go: say which along the top.
    val viewOnlyNotice = remoteInputNotice(state.screen?.input)
    val viewOnly = viewOnlyNotice != null
    val live = blocker == null
    val close = @Composable { GlassCircleButton(Icons.Filled.Close, stringResource(Res.string.close), onClick = onClose, size = 44.dp, tag = "remote.close") }
    val keyboard =
        @Composable {
            GlassCircleButton(
                Icons.Outlined.Keyboard,
                stringResource(Res.string.remote_keyboard),
                onClick = { keyboardOpen = !keyboardOpen },
                size = 44.dp,
                enabled = live && !viewOnly,
                tag = "remote.keyboard",
            )
        }
    val rotate =
        @Composable {
            GlassCircleButton(
                Icons.Outlined.ScreenRotation,
                stringResource(Res.string.remote_rotate),
                onClick = { landscape = !landscape },
                size = 44.dp,
                tag = "remote.rotate",
            )
        }
    val picture =
        @Composable { modifier: Modifier ->
            Box(modifier, contentAlignment = Alignment.Center) {
                if (live && viewerUrl != null) {
                    RemoteDesktopSurface(
                        target = viewerUrl,
                        modifier = Modifier.fillMaxSize(),
                        keyboardOpen = keyboardOpen && !viewOnly,
                        onKeyboardClosed = { keyboardOpen = false },
                        cursor = state.screenCursor,
                    )
                    if (viewOnlyNotice != null) {
                        // Taps would go nowhere: swallow them, and say why along the top.
                        Box(Modifier.fillMaxSize().pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } } })
                        Text(
                            stringResource(viewOnlyNotice),
                            style = MaterialTheme.typography.bodySmall,
                            color = OnBlack,
                            textAlign = TextAlign.Center,
                            modifier =
                                Modifier
                                    .align(Alignment.TopCenter)
                                    .fillMaxWidth()
                                    .background(Color.Black.copy(alpha = 0.6f))
                                    .padding(horizontal = 16.dp, vertical = 8.dp)
                                    .testTag("remote.viewOnly"),
                        )
                    }
                } else {
                    Column(Modifier.padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Icons.Outlined.LaptopChromebook, contentDescription = null, tint = OnBlack.copy(alpha = 0.5f), modifier = Modifier.size(48.dp))
                        Text(
                            stringResource(remoteScreenBlockerResource(blocker ?: RemoteScreenBlocker.Offline)),
                            color = OnBlack.copy(alpha = 0.7f),
                            textAlign = TextAlign.Center,
                            modifier = Modifier.testTag("remote.unavailable"),
                        )
                    }
                }
            }
        }
    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black).safeDrawingPadding().testTag("remote")) {
        if (maxWidth > maxHeight) {
            Row(Modifier.fillMaxSize()) {
                Column(Modifier.fillMaxHeight().padding(8.dp), verticalArrangement = Arrangement.SpaceBetween) {
                    close()
                    keyboard()
                }
                picture(Modifier.weight(1f).fillMaxHeight())
                Column(Modifier.fillMaxHeight().padding(8.dp), verticalArrangement = Arrangement.Bottom) { rotate() }
            }
        } else {
            Column(Modifier.fillMaxSize()) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    close()
                    Title(state, Modifier.weight(1f))
                }
                picture(Modifier.weight(1f).fillMaxWidth())
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    keyboard()
                    Text(
                        stringResource(if (keyboardOpen) Res.string.remote_keyboard_hint else Res.string.remote_control_hint),
                        style = MaterialTheme.typography.bodySmall,
                        color = OnBlack.copy(alpha = 0.5f),
                        textAlign = TextAlign.Center,
                        modifier = Modifier.weight(1f),
                    )
                    rotate()
                }
            }
        }
    }
}

/** The computer's name, and how the phone reaches it. */
@Composable
private fun Title(state: MirrorState, modifier: Modifier) {
    Column(modifier) {
        Text(
            state.desktop?.desktopName ?: stringResource(Res.string.remote_control),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold,
            color = OnBlack,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.semantics { heading() },
        )
        val indicator = LinkIndicator.of(state.link)
        Text(
            (if (indicator == LinkIndicator.Online) linkDetail(state.link) else null) ?: describe(indicator),
            style = MaterialTheme.typography.bodySmall,
            color = OnBlack.copy(alpha = 0.6f),
            maxLines = 1,
        )
    }
}

/**
 * Why the desktop's picture is view-only, or null when taps and keys reach it: macOS may
 * withhold Accessibility ([RemoteInputState.PermissionDenied]), or the desktop may not be
 * able to inject input at all ([RemoteInputState.Unsupported]), each with its own notice.
 */
internal fun remoteInputNotice(input: RemoteInputState?): StringResource? =
    when (input) {
        RemoteInputState.PermissionDenied -> Res.string.remote_input_permission_denied
        RemoteInputState.Unsupported -> Res.string.remote_input_unsupported
        else -> null
    }

/** Why the remote desktop page cannot show the picture right now. */
internal enum class RemoteScreenBlocker {
    NotAllowed,
    Offline,
    UpdateDesktop,
    PermissionDenied,
    Unavailable,
}

/**
 * Why the desktop's picture cannot be shown, or null when it can, most fundamental first:
 * remote control turned off for this phone, offline/not paired/no relay, a desktop too old
 * to capture its screen on demand, or a screen macOS will not record or the desktop could
 * not share. Derived from live state, so a later `Streaming` status shows the picture again.
 */
internal fun remoteScreenBlocker(
    allowed: Boolean,
    online: Boolean,
    hasDesktop: Boolean,
    viewerUrlPresent: Boolean,
    desktopScreen: Boolean,
    screen: RemoteScreenState?,
): RemoteScreenBlocker? =
    when {
        !allowed -> RemoteScreenBlocker.NotAllowed
        !online || !hasDesktop || !viewerUrlPresent -> RemoteScreenBlocker.Offline
        !desktopScreen -> RemoteScreenBlocker.UpdateDesktop
        screen == RemoteScreenState.PermissionDenied -> RemoteScreenBlocker.PermissionDenied
        screen == RemoteScreenState.Unavailable -> RemoteScreenBlocker.Unavailable
        else -> null
    }

internal fun remoteScreenBlockerResource(blocker: RemoteScreenBlocker): StringResource =
    when (blocker) {
        RemoteScreenBlocker.NotAllowed -> Res.string.remote_control_not_allowed
        RemoteScreenBlocker.Offline -> Res.string.remote_control_offline
        RemoteScreenBlocker.UpdateDesktop -> Res.string.remote_screen_update_desktop
        RemoteScreenBlocker.PermissionDenied -> Res.string.remote_screen_permission_denied
        RemoteScreenBlocker.Unavailable -> Res.string.remote_screen_unavailable
    }

private val OnBlack = Color.White
