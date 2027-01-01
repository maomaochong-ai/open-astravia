package org.astravia.android.app

import com.russhwolf.settings.Settings
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import org.astravia.android.core.nowEpochMs
import org.astravia.android.data.remote.MemorySessionCache
import org.astravia.android.data.remote.SessionCache
import org.astravia.android.domain.remote.connection.KtorWebSocketRemoteTransport
import org.astravia.android.domain.remote.connection.PlatformRemoteLogger
import org.astravia.android.domain.remote.link.P2pRemoteTransportFactory
import org.astravia.android.domain.remote.pairing.SecretStore
import org.astravia.android.domain.remote.pairing.SettingsSecretStore
import org.astravia.android.domain.work.DesktopConnections
import org.astravia.android.domain.work.DesktopMirror
import org.astravia.android.domain.work.DesktopOverview
import org.astravia.android.domain.work.MirrorPlatform
import org.astravia.android.domain.work.MirrorState

/**
 * The process-wide dependencies. [scope] is bound to the main thread: the desktop
 * mirrors and their links run on it, so their state needs no locking.
 */
class AppContainer(
    val preferences: AppPreferences = AppPreferences(),
    val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate),
    mirrorOverride: DesktopMirror? = null,
    /** Multiple paired desktops; when omitted, the single mirror is the only desktop (tests and previews). */
    val connections: DesktopConnections? = null,
) {
    private val fallbackMirror: DesktopMirror? =
        if (connections == null) mirrorOverride ?: DesktopMirror(defaultMirrorPlatform(preferences, scope), scope) else null

    /** The active desktop's mirror. With [connections], switching changes what this returns. */
    val mirror: DesktopMirror
        get() = connections?.activeMirror ?: checkNotNull(fallbackMirror)

    /** The active desktop's state, re-emitting when another desktop becomes current. */
    val activeState: StateFlow<MirrorState>
        get() = connections?.state ?: mirror.state

    private val singleOverviews = MutableStateFlow<List<DesktopOverview>>(emptyList())
    val desktops: StateFlow<List<DesktopOverview>>
        get() = connections?.desktops ?: singleOverviews

    private val singleStates = MutableStateFlow<Map<String, MirrorState>>(emptyMap())
    /** Every paired computer's live state, for notifications across all of them. */
    val desktopStates: StateFlow<Map<String, MirrorState>>
        get() = connections?.states ?: singleStates

    private val _visible = MutableStateFlow(false)
    private var screensOnView = 0

    /** Whether the app is on screen; notifications are only for when it is not. */
    val visible: StateFlow<Boolean> = _visible.asStateFlow()

    init {
        val multi = connections
        if (multi != null) {
            multi.start()
        } else {
            val single = checkNotNull(fallbackMirror)
            scope.launch {
                single.state.collect { state ->
                    val desktop = state.desktop
                    singleOverviews.value =
                        if (desktop == null) {
                            emptyList()
                        } else {
                            listOf(
                                DesktopOverview(
                                    id = desktop.desktopIdentityKey,
                                    name = desktop.desktopName,
                                    link = state.link,
                                    current = true,
                                    paired = state.paired,
                                ),
                            )
                        }
                    singleStates.value = if (desktop == null) emptyMap() else mapOf(desktop.desktopIdentityKey to state)
                }
            }
        }
        // Links rest in the background unless the user asked to be told about sessions there.
        val paired =
            if (multi != null) {
                multi.desktops.map { list -> list.any { it.paired } }
            } else {
                checkNotNull(fallbackMirror).state.map { it.paired }
            }
        scope.launch {
            combine(_visible, preferences.backgroundLink, paired.distinctUntilChanged()) { shown, background, hasPaired ->
                shown || (background && hasPaired)
            }.distinctUntilChanged().collect { shown ->
                if (multi != null) multi.setActive(shown) else fallbackMirror?.setActive(shown)
            }
        }
    }

    /** Starts every paired desktop's link; safe to call more than once. */
    fun start() {
        if (connections != null) connections.start() else fallbackMirror?.start()
    }

    fun saveProgress() {
        if (connections != null) connections.saveProgress() else fallbackMirror?.saveProgress()
    }

    /** Switches the desktop shown by the app; every other paired desktop stays online. */
    fun selectDesktop(key: String) {
        connections?.selectDesktop(key)
    }

    /** Forgets one paired desktop; switches to another when it was the active one. */
    fun unpairDesktop(key: String) {
        connections?.unpair(key)
    }

    /** The mirror that owns a notification's session, falling back to the active desktop. */
    fun mirrorFor(key: String?): DesktopMirror = connections?.mirrorFor(key) ?: mirror

    /**
     * A screen of the app came into view. Counted, not flagged: a shortcut or a notification
     * can open a second screen, which starts before the one it covers stops, and that stop
     * must not make the app count as gone while the new screen is showing.
     */
    fun screenStarted() {
        screensOnView += 1
        _visible.value = true
    }

    /** A screen of the app went out of view; the app is out of sight once none is left. */
    fun screenStopped() {
        screensOnView = (screensOnView - 1).coerceAtLeast(0)
        if (screensOnView > 0) return
        _visible.value = false
        saveProgress()
    }

    companion object {
        fun createDefault(): AppContainer = AppContainer()

        /**
         * The desktop mirror's device side. The platform entry point passes a persistent
         * [cache], Keystore-backed [secrets] and the device's name; previews fall back to plain storage.
         */
        fun defaultMirrorPlatform(
            preferences: AppPreferences,
            scope: CoroutineScope,
            cache: SessionCache = MemorySessionCache(),
            secrets: SecretStore = SettingsSecretStore(Settings()),
            deviceName: String = "Android",
            onTurnEnd: () -> Unit = {},
            createP2pTransport: P2pRemoteTransportFactory? = null,
            pluginViewsDir: File? = null,
        ): MirrorPlatform =
            MirrorPlatform(
                settings = Settings(),
                secrets = secrets,
                cache = cache,
                createTransport = { url, pairingSecret -> KtorWebSocketRemoteTransport(url, pairingSecret, scope) },
                createP2pTransport = createP2pTransport,
                pluginViewsDir = pluginViewsDir,
                deviceName = deviceName,
                now = ::nowEpochMs,
                onTurnEnd = onTurnEnd,
                legacyIdentitySecret = preferences.legacyRemoteIdentitySecret,
                logger = PlatformRemoteLogger,
            )
    }
}
