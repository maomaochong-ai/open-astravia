package org.astravia.android.domain.work

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.astravia.android.domain.remote.link.LinkSnapshot
import org.astravia.android.domain.remote.pairing.DesktopRecord
import org.astravia.android.domain.remote.pairing.PairingStore

/** One paired computer as the switcher lists it. */
data class DesktopOverview(
    val id: String,
    val name: String,
    val link: LinkSnapshot,
    val current: Boolean,
    val paired: Boolean,
)

/**
 * Keeps one [DesktopMirror] and its link alive for every paired desktop. Only the
 * selected mirror drives P2P and the screens; the others stay on the relay or LAN
 * and keep their sessions up to date, so switching takes effect without reconnecting.
 */
class DesktopConnections(
    private val platform: MirrorPlatform,
    private val scope: CoroutineScope,
) {
    private val pairingStore = PairingStore(platform.settings, platform.secrets)
    private val mirrors = LinkedHashMap<String, DesktopMirror>()
    private val overviewJobs = mutableMapOf<String, Job>()
    private var stateJob: Job? = null
    private var started = false

    private val _state = MutableStateFlow(MirrorState())
    val state: StateFlow<MirrorState> = _state.asStateFlow()

    private val _desktops = MutableStateFlow<List<DesktopOverview>>(emptyList())
    val desktops: StateFlow<List<DesktopOverview>> = _desktops.asStateFlow()

    private val _states = MutableStateFlow<Map<String, MirrorState>>(emptyMap())
    val states: StateFlow<Map<String, MirrorState>> = _states.asStateFlow()

    private val _activeKey = MutableStateFlow(PLACEHOLDER)
    val activeDesktopKey: StateFlow<String> = _activeKey.asStateFlow()

    val activeMirror: DesktopMirror
        get() = mirrors[_activeKey.value] ?: mirrors.values.firstOrNull() ?: error("desktop connections are not started")

    /** The mirror for a notification's desktop, falling back to the active one. */
    fun mirrorFor(key: String?): DesktopMirror = if (key == null) activeMirror else mirrors[key] ?: activeMirror

    fun start() {
        if (started) return
        started = true
        pairingStore.loadIfNeeded(platform.legacyIdentitySecret)
        val records = pairingStore.allRecords()
        if (records.isEmpty()) {
            val placeholder =
                DesktopMirror(
                    platform,
                    scope,
                    pairingStore = pairingStore,
                    fixedDesktopKey = null,
                    onDesktopPaired = ::onPaired,
                    onUnpaired = ::onUnlinked,
                )
            register(PLACEHOLDER, placeholder)
            placeholder.start()
            watchActive(PLACEHOLDER, placeholder)
            refreshOverviews()
            return
        }
        for (record in records) {
            val mirror =
                DesktopMirror(
                    platform,
                    scope,
                    pairingStore = pairingStore,
                    fixedDesktopKey = record.desktopIdentityKey,
                    onDesktopPaired = ::onPaired,
                    onUnpaired = ::onUnlinked,
                )
            register(record.desktopIdentityKey, mirror)
        }
        val current =
            pairingStore.currentDesktopKey?.takeIf { it in mirrors }
                ?: records.first().desktopIdentityKey
        for ((key, mirror) in mirrors) {
            if (key != current) mirror.setSelected(false)
        }
        select(current, persist = false)
        for (mirror in mirrors.values) mirror.start()
        refreshOverviews()
    }

    /** The app came to the foreground or went to the background. */
    fun setActive(value: Boolean) {
        for (mirror in mirrors.values) mirror.setActive(value)
    }

    fun saveProgress() {
        for (mirror in mirrors.values) mirror.saveProgress()
    }

    /** Switches the desktop shown by the app without touching the other connections. */
    fun selectDesktop(key: String) {
        select(key, persist = true)
    }

    fun unpair(key: String) {
        mirrors[key]?.unpair()
    }

    private fun register(key: String, mirror: DesktopMirror) {
        mirrors[key] = mirror
        overviewJobs[key] =
            scope.launch {
                mirror.state.collect { refreshOverviews() }
            }
    }

    private fun select(key: String, persist: Boolean) {
        if (key !in mirrors) return
        val previous = _activeKey.value
        if (previous == key) {
            if (persist) pairingStore.setCurrent(key)
            refreshOverviews()
            return
        }
        mirrors[previous]?.setSelected(false)
        _activeKey.value = key
        if (persist) pairingStore.setCurrent(key)
        val mirror = mirrors.getValue(key)
        mirror.setSelected(true)
        watchActive(key, mirror)
        refreshOverviews()
    }

    private fun watchActive(key: String, mirror: DesktopMirror) {
        stateJob?.cancel()
        _state.value = mirror.state.value
        stateJob =
            scope.launch {
                mirror.state.collect { next ->
                    if (_activeKey.value == key) _state.value = next
                }
            }
    }

    private fun removeMirror(key: String) {
        overviewJobs.remove(key)?.cancel()
        val mirror = mirrors.remove(key) ?: return
        mirror.shutdown()
    }

    private fun onPaired(record: DesktopRecord) {
        val key = record.desktopIdentityKey
        val oldKey = _activeKey.value
        val existing = mirrors[key]
        if (existing != null) {
            if (oldKey == key) {
                stateJob?.cancel()
                overviewJobs.remove(key)?.cancel()
                mirrors.remove(key)
                existing.shutdown()
                _activeKey.value = PLACEHOLDER
            } else {
                removeMirror(key)
            }
        }
        val added =
            DesktopMirror(
                platform = platform,
                scope = scope,
                pairingStore = pairingStore,
                fixedDesktopKey = key,
                onDesktopPaired = ::onPaired,
                onUnpaired = ::onUnlinked,
            )
        register(key, added)
        added.start()
        select(key, persist = true)
        if (oldKey == PLACEHOLDER || pairingStore.desktops.none { it.desktopIdentityKey == oldKey }) {
            removeMirror(oldKey)
        }
    }


    private fun onUnlinked(key: String) {
        val others = mirrors.keys.filter { it.isNotEmpty() && it != key }
        if (others.isEmpty()) {
            refreshOverviews()
            return
        }
        if (_activeKey.value == key) {
            val next =
                pairingStore.currentDesktopKey?.takeIf { it in mirrors && it != key }
                    ?: others.first()
            select(next, persist = true)
        }
        removeMirror(key)
        refreshOverviews()
    }

    private fun refreshOverviews() {
        val current = _activeKey.value
        val pairedKeys = pairingStore.desktops.map { it.desktopIdentityKey }.toSet()
        _states.value = mirrors.filterKeys { it in pairedKeys }.mapValues { it.value.state.value }
        _desktops.value =
            pairingStore.desktops.mapNotNull { stored ->
                val mirror = mirrors[stored.desktopIdentityKey] ?: return@mapNotNull null
                val state = mirror.state.value
                DesktopOverview(
                    id = stored.desktopIdentityKey,
                    name = stored.desktopName.takeIf { it.isNotBlank() } ?: state.desktop?.desktopName.orEmpty(),
                    link = state.link,
                    current = current == stored.desktopIdentityKey,
                    paired = state.paired,
                )
            }
    }

    private companion object {
        const val PLACEHOLDER = ""
    }
}
