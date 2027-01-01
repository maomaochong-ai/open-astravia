package org.astravia.android.domain.work

import com.russhwolf.settings.Settings
import com.russhwolf.settings.set
import java.io.File
import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.astravia.android.data.remote.SessionCache
import org.astravia.android.domain.remote.MAIN_SPACE_ID
import org.astravia.android.domain.remote.RemoteApi
import org.astravia.android.domain.remote.RemoteFileEntry
import org.astravia.android.domain.remote.RemoteFileInfo
import org.astravia.android.domain.remote.RemoteMessageEvent
import org.astravia.android.domain.remote.RemoteModelOption
import org.astravia.android.domain.remote.RemoteProjectSummary
import org.astravia.android.domain.remote.RemoteQuestionAnswer
import org.astravia.android.domain.remote.RemoteScreenCursor
import org.astravia.android.domain.remote.RemoteScreenStatus
import org.astravia.android.domain.remote.RemoteSessionState
import org.astravia.android.domain.remote.RemoteSessionStatus
import org.astravia.android.domain.remote.RemoteSessionSummary
import org.astravia.android.domain.remote.RemoteSpace
import org.astravia.android.domain.pluginviews.PluginAssetCache
import org.astravia.android.domain.pluginviews.PluginAssetChunk
import org.astravia.android.domain.pluginviews.PluginAssetKey
import org.astravia.android.domain.pluginviews.PluginAssetException
import org.astravia.android.domain.pluginviews.PluginAssetSource
import org.astravia.android.domain.pluginviews.PluginCallMethod
import org.astravia.android.domain.pluginviews.PluginView
import org.astravia.android.domain.pluginviews.PluginViewApi
import org.astravia.android.domain.pluginviews.PluginViewSource
import org.astravia.android.domain.pluginviews.PluginViews
import org.astravia.android.domain.pluginviews.RemoteToolCall
import org.astravia.android.domain.remote.TranscriptAction
import org.astravia.android.domain.remote.TranscriptItem
import org.astravia.android.domain.remote.TranscriptReducer
import org.astravia.android.domain.remote.TranscriptState
import org.astravia.android.domain.remote.connection.NoopRemoteLogger
import org.astravia.android.domain.remote.connection.RemoteRequestException
import org.astravia.android.domain.remote.connection.RemoteLogger
import org.astravia.android.domain.remote.desktopViewerUrl
import org.astravia.android.domain.remote.link.DesktopLink
import org.astravia.android.domain.remote.link.DesktopLinkOptions
import org.astravia.android.domain.remote.link.LinkOfflineException
import org.astravia.android.domain.remote.link.LinkSnapshot
import org.astravia.android.domain.remote.link.P2pRemoteTransportFactory
import org.astravia.android.domain.remote.link.RemoteTransportFactory
import org.astravia.android.domain.remote.pairing.DesktopRecord
import org.astravia.android.domain.remote.pairing.PairingFlow
import org.astravia.android.domain.remote.pairing.PairingFlowOptions
import org.astravia.android.domain.remote.pairing.PairingPhase
import org.astravia.android.domain.remote.pairing.PairingStore
import org.astravia.android.domain.remote.pairing.SecretStore
import org.astravia.android.domain.remote.pairing.StoredDesktop
import org.astravia.android.domain.remote.protocol.RemoteCrypto
import org.astravia.android.domain.remote.protocol.RemoteErrorCode
import org.astravia.android.domain.remote.protocol.RemoteEvent
import org.astravia.android.domain.remote.protocol.RemoteEventName
import org.astravia.android.domain.remote.protocol.RemoteRequestMethod
import org.astravia.android.domain.swarm.SwarmApi
import org.astravia.android.domain.swarm.SwarmView

@Serializable
enum class ConfirmPolicy {
    @SerialName("major") Major,
    @SerialName("important") Important,
    @SerialName("auto") Auto,
}

@Serializable
data class MirrorPreferences(
    val liveThinking: Boolean = true,
    val haptics: Boolean = true,
    val confirmPolicy: ConfirmPolicy = ConfirmPolicy.Important,
)

/** What the last failed action should tell the user; the screens word it. */
enum class MirrorError {
    NotConnected,
    Unknown,
}

/** Why the phone no longer syncs with the computer whose sessions it still shows. */
@Serializable
enum class UnlinkReason {
    /** Unpaired from the phone's settings. */
    @SerialName("here") UnpairedHere,

    /** The computer removed this phone. */
    @SerialName("computer") UnpairedOnComputer,
}

/** The computer an unpairing left behind, kept so its sessions stay readable across launches. */
@Serializable
private data class UnlinkedDesktop(val desktop: StoredDesktop, val reason: UnlinkReason)

/** The phone's whole view of the paired desktop. */
data class MirrorState(
    val ready: Boolean = false,
    val paired: Boolean = false,
    val desktop: StoredDesktop? = null,
    val link: LinkSnapshot = LinkSnapshot.Offline,
    val sessions: List<RemoteSessionSummary> = emptyList(),
    val sessionsLoaded: Boolean = false,
    /** The desktop's project list, the conversation bucket first; kept across launches. */
    val projects: List<RemoteProjectSummary> = emptyList(),
    /** The desktop's custom workspaces in its order, the main one not included; kept across launches. */
    val spaces: List<RemoteSpace> = emptyList(),
    /** Models each opened session may switch to, fetched on demand. */
    val models: Map<String, List<RemoteModelOption>> = emptyMap(),
    /** Models a new session may start with, kept across launches; see [DesktopMirror.loadNewSessionModels]. */
    val newSessionModels: List<RemoteModelOption> = emptyList(),
    /**
     * The model and level last used on this desktop, to start or switch a session;
     * New Session starts on it. Kept across launches.
     */
    val lastModelChoice: ModelChoice = ModelChoice(),
    val transcripts: Map<String, TranscriptState> = emptyMap(),
    /** Sessions opened by [DesktopMirror.startSession]: the local id the chat opened on → the desktop's id. */
    val startedSessions: Map<String, String> = emptyMap(),
    val startingSessions: Set<String> = emptySet(),
    val preferences: MirrorPreferences = MirrorPreferences(),
    val pairing: PairingPhase = PairingPhase.Idle,
    val lastError: MirrorError? = null,
    /**
     * Set after an unpairing: the phone no longer syncs with [desktop], but everything it
     * had from it stays readable. Pairing with that computer again carries on from there.
     */
    val unlinked: UnlinkReason? = null,
    /**
     * What the desktop said about its screen while the remote screen is open; null
     * otherwise, and from desktops that share it without being asked (ADR-0140).
     */
    val screen: RemoteScreenStatus? = null,
    /** Skills the composer may reference, per project; "" holds the global ones. In memory only. */
    val skillCatalogs: Map<String, SkillCatalog> = emptyMap(),
    /** The desktop's pointer shape while the screen is open; null draws a plain arrow. */
    val screenCursor: RemoteScreenCursor? = null,
    /** The tools whose call row a plugin draws itself, from the desktop that declares it (ADR-0173). In memory only. */
    val pluginViews: PluginViews? = null,
    /** Each session's running swarm, by the desktop's session id; only from a desktop that serves it. In memory only. */
    val swarms: Map<String, SwarmView> = emptyMap(),
) {
    val online: Boolean
        get() = link.isUsable

    /** The plugin view for `toolName`, only while the desktop says it serves plugin views. */
    fun pluginViewFor(toolName: String): PluginView? = if (link.desktop?.pluginViews == true) pluginViews?.viewFor(toolName) else null

    /** The session's swarm to show, or null when it has none or the desktop does not serve swarms. */
    fun swarm(sessionId: String): SwarmView? = if (link.desktop?.swarm == true) swarms[resolve(sessionId)] else null

    /** The plugin views to draw, or null where the desktop does not serve them. */
    val shownPluginViews: PluginViews?
        get() = pluginViews?.takeIf { link.desktop?.pluginViews == true }

    val conversationCwd: String?
        get() = projects.firstOrNull { it.isConversation }?.cwd

    /** The workspaces to list; with no custom workspace nothing about workspaces shows. */
    val workspaces: Workspaces
        get() = if (spaces.isEmpty()) Workspaces.None else Workspaces(spaces)

    /**
     * Where New Session starts from a chat: in its project, or for a conversation in its own
     * workspace (the main one when the desktop no longer has that workspace).
     */
    fun newSessionTarget(session: RemoteSessionSummary?): ProjectScope.Target =
        when {
            session == null -> ProjectScope.Conversations()
            session.projectCwd == conversationCwd -> ProjectScope.Conversations(workspaces.resolve(session.spaceId))
            else -> ProjectScope.Project(session.projectCwd)
        }

    /** The skill list for a prompt in `cwd`: a project's, or the global one. */
    fun skillCatalog(cwd: String?): SkillCatalog = skillCatalogs[skillScope(cwd)] ?: SkillCatalog()

    /** The desktop's display name for a referenced skill, when any list has it. */
    fun skillName(skill: SkillReference): String =
        skillCatalogs.values.firstNotNullOfOrNull { catalog -> catalog.options?.firstOrNull { it.id == skill.id }?.displayName } ?: skill.name

    /** A project's own skills, or "" for the global list: the conversation root has none of its own. */
    fun skillScope(cwd: String?): String = cwd?.takeIf { it.isNotEmpty() && it != conversationCwd } ?: ""

    /** What to call the project at `cwd`: its name on the desktop, else its folder's. */
    fun projectName(cwd: String): String =
        projects.firstOrNull { it.cwd == cwd }?.name
            ?: sessions.firstOrNull { it.projectCwd == cwd }?.projectName
            ?: cwd.trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\')

    fun count(group: SessionStatusGroup): Int = sessions.count { SessionStatusGroup.of(it.status) == group }

    fun transcript(sessionId: String): TranscriptState = transcripts[sessionId] ?: TranscriptState.Empty

    fun session(sessionId: String): RemoteSessionSummary? = sessions.firstOrNull { it.id == sessionId }

    /** The session's worktree was deleted: the desktop cannot open it any more, so its chat is not shown or fetched. */
    fun worktreeRemoved(sessionId: String): Boolean = session(resolve(sessionId))?.worktree?.removed == true

    /** The desktop's id for a session started with [DesktopMirror.startSession], or `sessionId` itself. */
    fun resolve(sessionId: String): String = startedSessions[sessionId] ?: sessionId

    /** Whether the first prompt of a session started with [DesktopMirror.startSession] is still on its way. */
    fun isStarting(sessionId: String): Boolean = sessionId in startingSessions
}

/** What the mirror needs from the device; tests swap in memory stores and a fake desktop. */
class MirrorPlatform(
    val settings: Settings,
    val secrets: SecretStore,
    val cache: SessionCache,
    val createTransport: RemoteTransportFactory,
    val deviceName: String,
    val now: () -> Long,
    val onTurnEnd: () -> Unit = {},
    /** The phone identity an earlier build stored in its preferences. */
    val legacyIdentitySecret: String? = null,
    val configureLink: (DesktopLinkOptions) -> DesktopLinkOptions = { it },
    val configurePairing: (PairingFlowOptions) -> PairingFlowOptions = { it },
    val logger: RemoteLogger = NoopRemoteLogger,
    val createP2pTransport: P2pRemoteTransportFactory? = null,
    /** Where the desktop's plugin view files are kept (ADR-0173); null shows plugin tool calls as plain cards. */
    val pluginViewsDir: File? = null,
    /** What the plugin view files are written on; tests run it on their own scheduler. */
    val pluginViewsDispatcher: CoroutineDispatcher = Dispatchers.Default,
)

/**
 * The phone's whole state for the paired desktop and every user action on it
 * (port of the iOS `AppModel.swift`). Owns the [DesktopLink]; screens read
 * [state] and call the actions.
 *
 * Everything runs on [scope], which must be confined to one thread (the main
 * thread in the app, the test dispatcher in tests): state is mutated without
 * locks, like the iOS main actor.
 */
class DesktopMirror(
    private val platform: MirrorPlatform,
    private val scope: CoroutineScope,
    private val pairingStore: PairingStore = PairingStore(platform.settings, platform.secrets),
    /** When set, this mirror belongs to one paired desktop and does not attach a different one. */
    private val fixedDesktopKey: String? = null,
    /** A managed mirror reports a newly paired desktop instead of replacing its own link. */
    private val onDesktopPaired: ((DesktopRecord) -> Unit)? = null,
    /** A managed mirror reports a revoked pairing so its owner can remove or switch it. */
    private val onUnpaired: ((String) -> Unit)? = null,
) {
    private val _state = MutableStateFlow(MirrorState())
    val state: StateFlow<MirrorState> = _state.asStateFlow()

    private val reducer = TranscriptReducer(platform.now)
    private var deviceId = ""
    private var link: DesktopLink? = null
    private var linkJobs = emptyList<Job>()
    private var desktopKey: String? = null

    private val fileCache = FileContentCache()

    /** The view host page's and plugins' files, fetched from the desktop on first use (ADR-0173). */
    private var pluginAssets: PluginAssetCache? = null

    /** Each paired desktop keeps its own plugin files, so simultaneous links never serve each other's. */
    private fun openPluginAssets(key: String): PluginAssetCache? {
        val dir = platform.pluginViewsDir ?: return null
        // Older builds shared one cache across computers; drop those unscoped files.
        File(dir, "host").deleteRecursively()
        File(dir, "plugins").deleteRecursively()
        val root = File(dir, "desktop-${key.take(32)}")
        return PluginAssetCache(
            root = root,
            dispatcher = platform.pluginViewsDispatcher,
            source = PluginAssetSource { assetKey, offset, length -> fetchPluginAsset(assetKey, offset, length) },
            // A WebRTC data channel drops a message over 256 KiB, as for `file.read`.
            chunkBytes = { RemoteFileReader.chunkBytes(_state.value.link.channel) },
            // A file the desktop no longer has under that revision: its views changed.
            onStale = { scope.launch { refreshPluginViews() } },
            log = { platform.logger.info(it, emptyMap()) },
        )
    }
    private var pluginViewsLoad: Job? = null

    /** Sessions [startSession] just sent their first prompt to; see [openSession]. */
    private val freshSessions = mutableSetOf<String>()
    private var flow: PairingFlow? = null
    private val transcriptSaves = mutableMapOf<String, Job>()
    private var unsavedSequence: Pair<String, Long>? = null
    private var sequenceSave: Job? = null
    private var active = true

    /** Whether this is the desktop currently shown by the app; background links stay on the relay or LAN. */
    private var selected = true

    /** The remote screen is open; the desktop captures only while it is and the app is in front. */
    private var screenOpen = false

    /** The desktop answers `screen.subscribe`, from its last `device.status`. */
    private var desktopScreen = false

    /** The screen subscription in flight; a newer open/close or reconnect supersedes it. */
    private var screenSync: Job? = null
    private var newSessionModelsLoad: Deferred<Unit>? = null
    private var recentSync: Job? = null

    /** The link, for the few callers that speak the protocol directly. */
    val currentLink: DesktopLink?
        get() = link

    private inline fun mutate(block: (MirrorState) -> MirrorState) {
        _state.update(block)
    }

    // Lifecycle

    fun start() {
        if (_state.value.ready) return
        pairingStore.loadIfNeeded(platform.legacyIdentitySecret)
        deviceId = platform.settings.getStringOrNull(DEVICE_ID_KEY)
            ?: "mobile-${RemoteCrypto.toBase64Url(RemoteCrypto.randomBytes(8))}".also { platform.settings[DEVICE_ID_KEY] = it }
        mutate { it.copy(preferences = decodePreferences(platform.settings.getStringOrNull(PREFERENCES_KEY))) }
        val record = fixedDesktopKey?.let(pairingStore::get) ?: pairingStore.getCurrent()
        record?.let(::attachLink) ?: restoreUnlinked()
        mutate { it.copy(ready = true) }
    }

    /** The app came to the foreground or went to the background. */
    fun setActive(value: Boolean) {
        val wasActive = active
        active = value
        if (!value) saveProgress()
        val foreground = value && selected
        link?.setForeground(foreground)
        if (foreground && !wasActive) link?.refresh()
        if (screenOpen && value != wasActive) syncScreen()
    }

    /** The app switched to or away from this desktop; other desktops keep their connection. */
    fun setSelected(value: Boolean) {
        if (selected == value) return
        selected = value
        val foreground = active && selected
        link?.setForeground(foreground)
        if (foreground) link?.refresh()
        if (!selected) {
            screenOpen = false
            screenSync?.cancel()
            screenSync = null
            mutate { it.copy(screen = null, screenCursor = null) }
        }
    }

    /** Stops this desktop's link without forgetting it, for removal from a multi-desktop registry. */
    fun shutdown() {
        flow?.cancel()
        flow = null
        detachLink()
    }

    /** The remote screen opened or closed: the desktop starts or stops capturing (ADR-0140). */
    fun setScreenOpen(open: Boolean) {
        if (screenOpen == open) return
        screenOpen = open
        if (open) link?.tryP2pNow()
        syncScreen()
    }

    private fun syncScreen() {
        // Only the newest subscription may write the screen state; an older, slower answer
        // would otherwise overwrite a newer open/close or a reconnect's fresh status.
        screenSync?.cancel()
        screenSync = null
        val current = link ?: return
        val wanted = screenOpen && active && selected
        if (!wanted) mutate { it.copy(screen = null, screenCursor = null) }
        // An older desktop shares the screen whenever the P2P link is up and knows no such request.
        if (!desktopScreen) return
        screenSync =
            scope.launch {
                try {
                    // `cursor`: this phone draws the pointer itself and wants its shape (ADR-0140).
                    val result =
                        current.request(
                            RemoteRequestMethod.ScreenSubscribe,
                            buildJsonObject {
                                put("active", wanted)
                                if (wanted) put("cursor", true)
                            },
                        )
                    // A later open or close has its own answer coming.
                    if (wanted == (screenOpen && active && selected)) mutate { it.copy(screen = if (wanted) RemoteApi.readScreenStatus(result) else null) }
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Throwable) {
                    platform.logger.warn("screen subscription failed", mapOf("active" to wanted, "error" to (error.message ?: "")))
                }
            }
    }

    fun refreshLink() {
        link?.refresh()
    }

    /** The relay's screen-sharing viewer for the paired desktop, when it has a relay. */
    fun viewerUrl(): String? {
        val record = desktopKey?.let(pairingStore::get) ?: return null
        val relay = record.relayBaseUrl ?: return null
        return desktopViewerUrl(relay, record.pairingId, record.mobileSecret)
    }

    // Pairing

    suspend fun pairWithCode(text: String): Boolean {
        val record = startFlow().pairWithCode(text) ?: return false
        finishPairing(record)
        return true
    }

    /** Pairs with the desktop at `host:port` on the local network, approved on the desktop. */
    suspend fun pairManually(endpoint: String): Boolean {
        val record = startFlow().pairManually(endpoint) ?: return false
        finishPairing(record)
        return true
    }

    fun cancelPairing() {
        flow?.cancel()
        flow = null
        mutate { it.copy(pairing = PairingPhase.Idle) }
    }

    /** Unpairs from the phone's settings: it stops syncing, and keeps what it has. */
    fun unpair() = unlink(UnlinkReason.UnpairedHere)

    /**
     * Ends the pairing, from either side, without taking anything away: the sessions and
     * chats the phone has stay on screen and across launches, read-only. Only the pairing's
     * credentials go. Pairing with the same computer again resumes syncing them.
     */
    private fun unlink(reason: UnlinkReason) {
        val key = desktopKey ?: return
        val desktop = _state.value.desktop
        val remaining = pairingStore.desktops.count { it.desktopIdentityKey != key }
        detachLink()
        pairingStore.revoke(key)
        // Keep the read-only fallback only when no other computer is still paired.
        if (desktop != null && remaining == 0) {
            platform.settings[UNLINKED_KEY] = json.encodeToString(UnlinkedDesktop.serializer(), UnlinkedDesktop(desktop, reason))
        }
        mutate {
            it.copy(
                paired = false,
                unlinked = reason,
                models = emptyMap(),
                pluginViews = null,
                swarms = emptyMap(),
                link = LinkSnapshot.Offline,
            )
        }
        swarmWatched.clear()
        onUnpaired?.invoke(key)
    }

    /** At launch without a pairing: the computer an earlier unpairing left, still readable. */
    private fun restoreUnlinked() {
        val saved =
            platform.settings.getStringOrNull(UNLINKED_KEY)
                ?.let { runCatching { json.decodeFromString(UnlinkedDesktop.serializer(), it) }.getOrNull() }
                ?: return
        val key = saved.desktop.desktopIdentityKey
        desktopKey = key
        pluginAssets = openPluginAssets(key)
        val cached = platform.cache.loadSessions(key)
        mutate {
            it.copy(
                desktop = saved.desktop,
                unlinked = saved.reason,
                sessions = cached,
                sessionsLoaded = cached.isNotEmpty(),
                projects = loadList(PROJECTS_KEY_PREFIX + key, RemoteProjectSummary.serializer()),
                spaces = loadList(SPACES_KEY_PREFIX + key, RemoteSpace.serializer()),
            )
        }
    }

    private fun startFlow(): PairingFlow {
        flow?.cancel()
        val options =
            PairingFlowOptions(
                identity = pairingStore.getIdentity(),
                deviceId = deviceId,
                deviceName = platform.deviceName,
                createTransport = platform.createTransport,
                onPhase = { phase -> mutate { it.copy(pairing = phase) } },
                now = platform.now,
                logger = platform.logger,
            )
        return PairingFlow(platform.configurePairing(options), scope).also { flow = it }
    }

    private fun finishPairing(record: DesktopRecord) {
        pairingStore.save(record)
        platform.settings.remove(UNLINKED_KEY)
        val paired = onDesktopPaired
        if (paired != null) {
            paired(record)
        } else {
            attachLink(record)
        }
        mutate { it.copy(pairing = PairingPhase.Idle) }
    }

    // Link

    private fun attachLink(record: DesktopRecord) {
        detachLink()
        freshSessions.clear()
        fileCache.clear()
        val key = record.desktopIdentityKey
        desktopKey = key
        pluginAssets = openPluginAssets(key)
        val cached = platform.cache.loadSessions(key)
        mutate {
            it.copy(
                paired = true,
                unlinked = null,
                desktop = record.stored,
                sessions = cached,
                sessionsLoaded = cached.isNotEmpty(),
                projects = loadList(PROJECTS_KEY_PREFIX + key, RemoteProjectSummary.serializer()),
                spaces = loadList(SPACES_KEY_PREFIX + key, RemoteSpace.serializer()),
                models = emptyMap(),
                newSessionModels = loadList(MODELS_KEY_PREFIX + key, RemoteModelOption.serializer()),
                lastModelChoice =
                    platform.settings.getStringOrNull(LAST_MODEL_KEY_PREFIX + key)
                        ?.let { runCatching { json.decodeFromString(ModelChoice.serializer(), it) }.getOrNull() }
                        ?: ModelChoice(),
                transcripts = emptyMap(),
                skillCatalogs = emptyMap(),
                pluginViews = null,
                swarms = emptyMap(),
                link = LinkSnapshot.Offline,
            )
        }
        swarmWatched.clear()
        startLink(record)
    }

    /** Opens the link to `record`'s desktop; what the phone shows of it is left as it is. */
    private fun startLink(record: DesktopRecord) {
        val key = record.desktopIdentityKey
        val options =
            DesktopLinkOptions(
                desktop = record,
                identity = pairingStore.getIdentity(),
                deviceId = deviceId,
                deviceName = platform.deviceName,
                createTransport = platform.createTransport,
                createP2pTransport = platform.createP2pTransport,
                p2pTarget = record.relayBaseUrl?.let { desktopViewerUrl(it, record.pairingId, record.mobileSecret) },
                now = platform.now,
                onSequence = { sequence -> keepSequence(key, sequence) },
                onLanEndpoints = { endpoints -> pairingStore.update(key) { it.copy(lanEndpoints = endpoints) } },
                logger = platform.logger,
            )
        val next = DesktopLink(platform.configureLink(options), scope)
        link = next
        linkJobs =
            listOf(
                scope.launch {
                    next.snapshot.collect { snapshot ->
                        // Unpair nulls [link] before the socket stops. A late "connecting"
                        // frame from that stop must not put the page back into connecting.
                        if (link !== next) return@collect
                        val wasOnline = _state.value.link.isUsable
                        mutate { it.copy(link = snapshot) }
                        if (!wasOnline && snapshot.isUsable) scope.launch { refreshSessions() }
                    }
                },
                scope.launch { next.events.collect(::handleEvent) },
            )
        next.setForeground(active && selected)
        next.start()
    }

    /**
     * Remembers the last event seen, for a relaunch to resume from. A streaming reply is
     * hundreds of events, and saving the pairing for each one kept the main thread busy
     * and made leaving the app wait for every write; it is saved at most every couple of
     * seconds, and at once when the app leaves the screen. A relaunch that resumes a little
     * early only sees a few events again, which are dropped as duplicates.
     */
    private fun keepSequence(key: String, sequence: Long) {
        unsavedSequence = key to sequence
        if (sequenceSave?.isActive == true) return
        sequenceSave =
            scope.launch {
                delay(SEQUENCE_SAVE_DELAY_MS)
                sequenceSave = null
                saveProgress()
            }
    }

    /** Saves where the phone got to in the desktop's events now, as the app leaves the screen. */
    fun saveProgress() {
        sequenceSave?.cancel()
        sequenceSave = null
        val (key, sequence) = unsavedSequence ?: return
        unsavedSequence = null
        pairingStore.update(key) { it.copy(lastEventSequence = sequence, lastSeenAt = platform.now()) }
    }

    private fun detachLink() {
        saveProgress()
        linkJobs.forEach(Job::cancel)
        linkJobs = emptyList()
        val stopping = link
        link = null
        stopping?.stop()
    }

    /**
     * The desktop moved access away from home to another relay, and says so before it
     * switches: remember the new address and reconnect with it, keeping the chats as
     * they are, so the phone is not left calling a relay the desktop no longer uses.
     */
    private fun followRelay(relay: String?) {
        if (relay == null) return
        val key = desktopKey ?: return
        val record = pairingStore.get(key) ?: return
        if (record.desktopIdentityKey != key || record.relayBaseUrl == relay) return
        pairingStore.update(key) { it.copy(relayBaseUrl = relay) }
        platform.logger.info("desktop moved to another relay", emptyMap())
        // Not from inside the event collection that detaching the link cancels.
        scope.launch {
            val moved = pairingStore.get(key)?.takeIf { it.desktopIdentityKey == desktopKey } ?: return@launch
            detachLink()
            mutate { it.copy(desktop = moved.stored) }
            startLink(moved)
        }
    }

    private fun requireLink(): DesktopLink = link ?: throw LinkOfflineException()

    private fun reportError(error: Throwable) {
        if (error is CancellationException) throw error
        platform.logger.warn("desktop action failed", mapOf("error" to error::class.simpleName))
        mutate { it.copy(lastError = if (error is LinkOfflineException) MirrorError.NotConnected else MirrorError.Unknown) }
    }

    // Events

    private fun dispatch(sessionId: String, action: TranscriptAction) {
        val next = reducer.reduce(_state.value.transcript(sessionId), action)
        mutate { it.copy(transcripts = it.transcripts + (sessionId to next)) }
        scheduleTranscriptSave(sessionId, next)
    }

    private fun scheduleTranscriptSave(sessionId: String, transcript: TranscriptState) {
        val key = desktopKey ?: return
        if (transcript.stale || !transcript.loaded) return
        transcriptSaves[sessionId]?.cancel()
        transcriptSaves[sessionId] =
            scope.launch {
                delay(TRANSCRIPT_SAVE_DELAY_MS)
                transcriptSaves.remove(sessionId)
                platform.cache.saveTranscript(key, sessionId, transcript.items)
            }
    }

    private fun patchSession(sessionId: String, patch: (RemoteSessionSummary) -> RemoteSessionSummary) {
        mutate { state -> state.copy(sessions = state.sessions.map { if (it.id == sessionId) patch(it) else it }) }
    }

    private fun handleEvent(event: RemoteEvent) {
        val sessionId = event.sessionId
        when (event.name) {
            RemoteEventName.DeviceRevoked -> onRevoked()
            RemoteEventName.DeviceStatus -> {
                val status = RemoteApi.readDeviceStatus(event.payload)
                followRelay(status?.relayBaseUrl)
                desktopScreen = status?.screen == true
                // Sent on every connection, so the views are asked for again after a reconnect.
                if (status?.pluginViews == true) refreshPluginViews() else if (status != null) applyPluginViews(null)
                // The desktop forgets a phone that went offline, so the swarms of the open chats are asked for again.
                if (status?.swarm == true) {
                    swarmWatched.forEach { id -> scope.launch { fetchSwarm(id, declared = true) } }
                } else if (status != null) {
                    mutate { it.copy(swarms = emptyMap()) }
                }
                // Sent on every connection: a desktop that lost the phone for a moment forgot it was watching.
                if (screenOpen && active && selected) syncScreen()
            }
            RemoteEventName.ScreenStatus ->
                if (screenOpen && active && selected) mutate { it.copy(screen = RemoteApi.readScreenStatus(event.payload) ?: it.screen) }
            RemoteEventName.ScreenCursor ->
                if (screenOpen && active && selected) RemoteApi.readScreenCursor(event.payload)?.let { cursor -> mutate { it.copy(screenCursor = cursor) } }
            RemoteEventName.PluginViews -> if (_state.value.link.desktop?.pluginViews == true) applyPluginViews(PluginViewApi.readViews(event.payload))
            RemoteEventName.SessionSwarm -> if (sessionId != null && _state.value.link.desktop?.swarm == true) applySwarm(sessionId, SwarmApi.readSwarm(event.payload))
            RemoteEventName.SessionList -> keepSessions(RemoteApi.readSessionSummaries(event.payload))
            RemoteEventName.SessionState -> {
                if (sessionId == null) return
                dispatch(sessionId, TranscriptAction.State(RemoteApi.readSessionState(event.payload)))
                // The reducer keeps a pending question over a plain "running"; the list follows it.
                val status = _state.value.transcript(sessionId).sessionState.status
                patchSession(sessionId) { it.copy(status = status, updatedAt = platform.now()) }
            }
            RemoteEventName.SessionMessage -> {
                if (sessionId == null) return
                val message = RemoteApi.readMessageEvent(event.payload, platform.now) ?: return
                if (message is RemoteMessageEvent.ThinkingDelta && !_state.value.preferences.liveThinking) return
                dispatch(sessionId, TranscriptAction.Message(message))
                if (message is RemoteMessageEvent.TurnEnd && _state.value.preferences.haptics && active && selected) platform.onTurnEnd()
                if (message is RemoteMessageEvent.User) patchSession(sessionId) { it.copy(preview = message.text, updatedAt = message.at) }
            }
            RemoteEventName.SessionTool -> {
                if (sessionId == null) return
                val tool = RemoteApi.readToolEvent(event.payload) ?: return
                dispatch(sessionId, TranscriptAction.Tool(tool))
            }
            RemoteEventName.SessionInput -> {
                if (sessionId == null) return
                val payload = event.payload as? JsonObject ?: return
                when (payload.string("kind")) {
                    "question" -> {
                        val request = RemoteApi.readQuestionRequest(payload["request"]) ?: return
                        dispatch(sessionId, TranscriptAction.Question(request))
                        patchSession(sessionId) { it.copy(status = RemoteSessionStatus.WaitingInput, updatedAt = platform.now()) }
                    }
                    "resolved" -> {
                        val requestId = payload.string("requestId") ?: return
                        dispatch(sessionId, TranscriptAction.QuestionResolved(requestId))
                    }
                }
            }
            RemoteEventName.SessionResync -> {
                mutate { state -> state.copy(transcripts = state.transcripts.mapValues { (_, value) -> reducer.reduce(value, TranscriptAction.Resync) }) }
                scope.launch { refreshSessions() }
                swarmWatched.forEach { id -> scope.launch { fetchSwarm(id) } }
            }
            else -> Unit
        }
    }

    /** The computer removed this phone: it stops syncing, and keeps what it has. */
    private fun onRevoked() {
        // Detaching the link cancels the collector delivering this event, so it runs apart.
        scope.launch { unlink(UnlinkReason.UnpairedOnComputer) }
    }

    // Actions

    suspend fun refreshSessions() {
        try {
            val result = requireLink().request(RemoteRequestMethod.SessionList, buildJsonObject { put("limit", SESSION_LIST_LIMIT) })
            val list = RemoteApi.readSessionSummaries(result)
            keepSessions(list)
            // Ready before New Session opens. Only when it is cheap or there is nothing yet:
            // borrowing a session that is not open makes the desktop load it.
            if (_state.value.newSessionModels.isEmpty() || list.any { it.live }) scope.launch { loadNewSessionModels() }
            launchRecentSync()
            refreshProjects()
        } catch (_: LinkOfflineException) {
            // Offline: what was loaded or cached stays on screen.
        } catch (error: Throwable) {
            reportError(error)
        }
    }

    private fun launchRecentSync() {
        if (recentSync?.isActive == true) return
        recentSync = scope.launch { syncRecent() }
    }

    /**
     * Keeps the whole chat of the most recent sessions on the phone, not only those opened
     * here, so they read in full offline and after an unpairing. Runs in the background once
     * the list is fresh, one session at a time, and fetches a session again only after it
     * changed on the desktop. `session.history` reads the saved chat without loading the
     * session on the desktop. Sessions still at work wait for their turn to end; one on
     * screen keeps its own copy up to date.
     */
    private suspend fun syncRecent() {
        val key = desktopKey ?: return
        val syncedKey = SYNCED_KEY_PREFIX + key
        val synced =
            platform.settings.getStringOrNull(syncedKey)
                ?.let { runCatching { json.decodeFromString(syncedSerializer, it) }.getOrNull() }
                .orEmpty()
                .toMutableMap()
        val due =
            _state.value.sessions
                .sortedByDescending { it.updatedAt }
                .take(RECENT_SYNC_LIMIT)
                .filter { session ->
                    SessionStatusGroup.of(session.status) != SessionStatusGroup.Processing &&
                        session.status != RemoteSessionStatus.WaitingInput &&
                        synced[session.id] != session.updatedAt &&
                        _state.value.transcripts[session.id]?.let { it.loaded && !it.stale } != true
                }
        for (session in due) {
            if (desktopKey != key) return
            try {
                val history = requireLink().request(RemoteRequestMethod.SessionHistory, sessionId = session.id)
                val entries = RemoteApi.readTranscriptEntries(history)
                val state = RemoteApi.readSessionState((history as? JsonObject)?.get("state"))
                val items = reducer.reduce(TranscriptState.Empty, TranscriptAction.History(entries, state)).items
                if (desktopKey != key) return
                platform.cache.saveTranscript(key, session.id, items)
                synced[session.id] = session.updatedAt
            } catch (error: CancellationException) {
                throw error
            } catch (_: LinkOfflineException) {
                break
            } catch (error: Throwable) {
                // One session that cannot be read does not stop the others.
                platform.logger.info("recent session sync skipped", mapOf("error" to error::class.simpleName))
            }
        }
        // Only sessions still listed are remembered, so the record does not grow forever.
        val listed = _state.value.sessions.mapTo(HashSet()) { it.id }
        platform.settings[syncedKey] = json.encodeToString(syncedSerializer, synced.filterKeys { it in listed })
    }

    suspend fun refreshProjects() {
        try {
            val result = requireLink().request(RemoteRequestMethod.ProjectList)
            val list = RemoteApi.readProjectSummaries(result)
            if (list.isEmpty()) return
            val spaces = RemoteApi.readSpaces(result)
            mutate { it.copy(projects = list, spaces = spaces) }
            desktopKey?.let {
                saveList(PROJECTS_KEY_PREFIX + it, RemoteProjectSummary.serializer(), list)
                saveList(SPACES_KEY_PREFIX + it, RemoteSpace.serializer(), spaces)
            }
        } catch (_: LinkOfflineException) {
            // Offline: what was loaded or cached stays on screen.
        } catch (error: Throwable) {
            reportError(error)
        }
    }

    /**
     * Fetches the session's history, except right after [startSession]: the desktop
     * accepts a prompt before its agent records it, so history taken then lacks the
     * prompt and would wipe it off the chat. The chat already has everything then.
     */
    suspend fun openSession(sessionId: String) {
        val fresh = freshSessions.remove(sessionId) && _state.value.transcripts[sessionId]?.stale == false
        val key = desktopKey
        // Events for a chat never opened leave only a partial one: the cached copy is fuller.
        if (_state.value.transcripts[sessionId]?.loaded != true && key != null) {
            platform.cache.loadTranscript(key, sessionId)?.let { cached ->
                val restored = TranscriptState.Empty.copy(items = cached, loaded = true, stale = true)
                mutate { it.copy(transcripts = it.transcripts + (sessionId to restored)) }
            }
        }
        try {
            val current = requireLink()
            val opened = current.request(RemoteRequestMethod.SessionOpen, sessionId = sessionId)
            swarmWatched += sessionId
            scope.launch { fetchSwarm(sessionId) }
            if (fresh) {
                patchSession(sessionId) { it.copy(live = true) }
                return
            }
            val history = current.request(RemoteRequestMethod.SessionHistory, sessionId = sessionId)
            val entries = RemoteApi.readTranscriptEntries(history)
            val sessionState = RemoteApi.readSessionState((history as? JsonObject)?.get("state") ?: (opened as? JsonObject)?.get("state"))
            dispatch(sessionId, TranscriptAction.History(entries, sessionState))
            patchSession(sessionId) { it.copy(status = sessionState.status, live = true) }
        } catch (_: LinkOfflineException) {
            // Offline: what was loaded or cached stays on screen.
        } catch (error: Throwable) {
            reportError(error)
        }
    }

    // Files (ADR-0139)

    private fun requireFiles(): DesktopLink {
        val current = requireLink()
        if (_state.value.link.desktop?.fileRead != true) throw FileViewException(FileViewError.UnsupportedDesktop)
        return current
    }

    /** A folder inside the session's working directory; "" is the directory itself. Throws [FileViewException]. */
    suspend fun listFiles(sessionId: String, path: String): List<RemoteFileEntry> =
        fileRequest {
            val payload = if (path.isEmpty()) null else buildJsonObject { put("path", path) }
            RemoteApi.readFileEntries(requireFiles().request(RemoteRequestMethod.FileList, payload, sessionId))
                .sortedWith(compareBy<RemoteFileEntry> { !it.isDirectory }.thenBy { it.name.lowercase() })
        }

    /** What `href` (a link as the assistant wrote it, or a listed path) points at. Throws [FileViewException]. */
    suspend fun statFile(sessionId: String, href: String): RemoteFileInfo =
        fileRequest {
            RemoteApi.readFileInfo(requireFiles().request(RemoteRequestMethod.FileStat, buildJsonObject { put("path", href) }, sessionId))
                ?: throw FileViewException(FileViewError.Failed)
        }

    /** The whole file, from this launch's cache while it is unchanged. Throws [FileViewException]. */
    suspend fun readFile(sessionId: String, info: RemoteFileInfo): FileContent =
        fileRequest {
            if (info.isDirectory) throw FileViewException(FileViewError.NotAFile)
            // Not judged by `info.size`: the desktop scales a large photo down to fit, so only
            // the size of what it sends, in the first chunk, says whether it is too large.
            fileCache.get(sessionId, info)?.let { return@fileRequest it }
            val current = requireFiles()
            RemoteFileReader.read(info.path, { RemoteFileReader.chunkBytes(_state.value.link.channel) }) { payload ->
                current.request(RemoteRequestMethod.FileRead, payload, sessionId)
            }.also { fileCache.put(sessionId, info, it) }
        }

    private inline fun <T> fileRequest(block: () -> T): T =
        try {
            block()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            throw error as? FileViewException ?: FileViewException(FileViewError.from(error))
        }

    // Swarm (read-only; the phone stops it through `session.abort`, decisions are made on the computer)

    /** Chats opened here: the desktop pushes their swarm once asked, and forgets that when the phone goes offline. */
    private val swarmWatched = mutableSetOf<String>()

    /** Asks the desktop for the session's swarm, only when it declares `swarm`: an older one drops the link on the method. */
    private suspend fun fetchSwarm(sessionId: String, declared: Boolean = _state.value.link.desktop?.swarm == true) {
        if (!declared) return
        val current = link ?: return
        try {
            applySwarm(sessionId, SwarmApi.readSwarm(current.request(RemoteRequestMethod.SessionSwarm, sessionId = sessionId)))
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            platform.logger.info("session.swarm failed", mapOf("error" to error::class.simpleName))
        }
    }

    private fun applySwarm(sessionId: String, swarm: SwarmView?) {
        if (_state.value.swarms[sessionId] == swarm) return
        mutate { it.copy(swarms = if (swarm == null) it.swarms - sessionId else it.swarms + (sessionId to swarm)) }
    }

    // Plugin views (ADR-0173)

    /** Asks the desktop which tools plugins draw, unless that is already being asked. */
    private fun refreshPluginViews() {
        if (pluginAssets == null || pluginViewsLoad?.isActive == true) return
        val current = link ?: return
        pluginViewsLoad =
            scope.launch {
                try {
                    applyPluginViews(PluginViewApi.readViews(current.request(RemoteRequestMethod.PluginViews)), fromLoad = true)
                } catch (error: Throwable) {
                    if (error is CancellationException) throw error
                    platform.logger.info("plugin.views failed", mapOf("error" to error::class.simpleName))
                }
            }
    }

    /** What the desktop lists now; files of builds and revisions it no longer lists are deleted. */
    private fun applyPluginViews(views: PluginViews?, fromLoad: Boolean = false) {
        if (!fromLoad) pluginViewsLoad?.cancel()
        val assets = pluginAssets
        if (assets == null || _state.value.pluginViews == views) return
        mutate { it.copy(pluginViews = views) }
        if (views != null) {
            scope.launch { assets.retain(views.hostVersion, views.views.map { it.plugin.id to it.plugin.revision }.toSet()) }
        }
    }

    private suspend fun fetchPluginAsset(key: PluginAssetKey, offset: Long, length: Int?): PluginAssetChunk {
        // The link is used from [scope] only; the cache calls from its own threads. The failure is
        // carried out as a value so that it ends this request, not the scope it runs in.
        val outcome =
            scope.async {
                try {
                    Result.success(
                        PluginViewApi.readAssetChunk(
                            requireLink().request(RemoteRequestMethod.PluginAsset, PluginViewApi.assetPayload(key, offset, length)),
                        ) ?: throw PluginAssetException(PluginAssetException.Kind.Failed, "unreadable chunk"),
                    )
                } catch (error: CancellationException) {
                    throw error
                } catch (error: RemoteRequestException) {
                    Result.failure(
                        PluginAssetException(
                            when (error.remoteError.code) {
                                RemoteErrorCode.FileChanged -> PluginAssetException.Kind.Stale
                                RemoteErrorCode.NotFound, RemoteErrorCode.Forbidden, RemoteErrorCode.InvalidFrame -> PluginAssetException.Kind.NotFound
                                else -> PluginAssetException.Kind.Failed
                            },
                            error.message,
                            error,
                        ),
                    )
                } catch (error: LinkOfflineException) {
                    Result.failure(PluginAssetException(PluginAssetException.Kind.Failed, "offline", error))
                } catch (error: PluginAssetException) {
                    Result.failure(error)
                }
            }.await()
        return outcome.getOrThrow()
    }

    /** What the plugin view cards of `sessionId` need; null where the phone keeps no plugin files. */
    fun pluginViewSource(sessionId: String): PluginViewSource? {
        val assets = pluginAssets ?: return null
        return object : PluginViewSource {
            override val assets: PluginAssetCache = assets

            override suspend fun toolCall(toolCallId: String): RemoteToolCall =
                PluginViewApi.readToolCall(
                    requireLink().request(RemoteRequestMethod.ToolCall, PluginViewApi.toolCallPayload(toolCallId), _state.value.resolve(sessionId)),
                ) ?: throw IllegalStateException("tool.call returned no call")

            override suspend fun call(pluginId: String, method: PluginCallMethod, args: List<JsonElement>): JsonElement =
                PluginViewApi.readCallResult(requireLink().request(RemoteRequestMethod.PluginCall, PluginViewApi.callPayload(pluginId, method, args)))

            // The message goes out as the phone user's own, to the session the card is in.
            override suspend fun sendPrompt(text: String): Boolean = this@DesktopMirror.sendPrompt(_state.value.resolve(sessionId), text) != null

            override fun notify(message: String, variant: String?) {
                platform.logger.info("plugin view notice", mapOf("variant" to (variant ?: "info")))
            }
        }
    }

    /**
     * Fetches the skills a prompt in `cwd` may reference; the last list stays on screen
     * meanwhile. `cwd` is a project, or null or the conversation root for the global ones.
     */
    suspend fun loadSkills(cwd: String?) {
        val scope = _state.value.skillScope(cwd)
        if (_state.value.skillCatalogs[scope]?.loading == true) return
        mutate { it.copy(skillCatalogs = it.skillCatalogs + (scope to (it.skillCatalogs[scope] ?: SkillCatalog()).copy(loading = true, failed = false))) }
        try {
            val payload = if (scope.isEmpty()) null else buildJsonObject { put("cwd", scope) }
            val options = RemoteApi.readSkillOptions(requireLink().request(RemoteRequestMethod.SkillList, payload))
            mutate { it.copy(skillCatalogs = it.skillCatalogs + (scope to SkillCatalog(options))) }
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            mutate { it.copy(skillCatalogs = it.skillCatalogs + (scope to (it.skillCatalogs[scope] ?: SkillCatalog()).copy(loading = false, failed = true))) }
            platform.logger.info("skill.list failed", mapOf("error" to error::class.simpleName))
        }
    }

    suspend fun loadModels(sessionId: String) {
        try {
            val options = RemoteApi.readModelOptions(requireLink().request(RemoteRequestMethod.ModelList, sessionId = sessionId))
            mutate { it.copy(models = it.models + (sessionId to options)) }
            // Every session reads the same registry, so any list also serves New Session.
            if (options.isNotEmpty()) keepNewSessionModels(options)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            // An older desktop does not know `model.list`; the title then just shows the model.
            platform.logger.info("model.list unavailable", mapOf("error" to error::class.simpleName))
        }
    }

    /**
     * The desktop lists models per session and every session reads the same
     * registry, so a new session borrows another one's list. A session the desktop
     * already has open answers at once; any other one is loaded from disk first,
     * which takes seconds, so an open one is preferred and the last list is kept
     * for the next launch. Concurrent calls share one request.
     */
    suspend fun loadNewSessionModels() {
        newSessionModelsLoad?.let { return it.await() }
        val load =
            scope.async {
                val sessions = _state.value.sessions
                val donor = sessions.filter { it.live }.maxByOrNull { it.updatedAt } ?: sessions.maxByOrNull { it.updatedAt }
                if (donor != null) loadModels(donor.id)
            }
        newSessionModelsLoad = load
        try {
            load.await()
        } finally {
            if (newSessionModelsLoad === load) newSessionModelsLoad = null
        }
    }

    private fun keepNewSessionModels(options: List<RemoteModelOption>) {
        if (options == _state.value.newSessionModels) return
        mutate { it.copy(newSessionModels = options) }
        desktopKey?.let { saveList(MODELS_KEY_PREFIX + it, RemoteModelOption.serializer(), options) }
    }

    private fun rememberModel(choice: ModelChoice) {
        if (choice == _state.value.lastModelChoice) return
        mutate { it.copy(lastModelChoice = choice) }
        desktopKey?.let { platform.settings[LAST_MODEL_KEY_PREFIX + it] = json.encodeToString(ModelChoice.serializer(), choice) }
    }

    /**
     * Switches the session's model and/or thinking level on the desktop, and remembers
     * where it landed for the next New Session.
     */
    suspend fun configure(sessionId: String, modelKey: String? = null, thinkingLevel: String? = null): Boolean {
        if (modelKey == null && thinkingLevel == null) return false
        val payload =
            buildJsonObject {
                modelKey?.let { put("modelKey", it) }
                thinkingLevel?.let { put("thinkingLevel", it) }
            }
        return try {
            val result = requireLink().request(RemoteRequestMethod.SessionConfigure, payload, sessionId)
            val state = RemoteApi.readSessionState((result as? JsonObject)?.get("state"))
            dispatch(sessionId, TranscriptAction.State(state))
            rememberModel(ModelChoice(state.modelKey ?: modelKey, state.thinkingLevel ?: thinkingLevel))
            true
        } catch (error: Throwable) {
            reportError(error)
            false
        }
    }

    /**
     * Sends a prompt; with no session a new one is created first, at `place`:
     * a project, or a workspace's conversations. Attachments are uploaded one
     * per request first. Returns the session that received it, or null when nothing was sent.
     */
    suspend fun sendPrompt(
        sessionId: String?,
        text: String,
        place: ProjectScope.Target = ProjectScope.Conversations(),
        modelKey: String? = null,
        thinkingLevel: String? = null,
        attachments: List<PromptAttachment> = emptyList(),
    ): String? {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return null
        return try {
            if (sessionId == null) rememberModel(ModelChoice(modelKey, thinkingLevel))
            val target =
                sessionId ?: createSession(place).also { created ->
                    // A failed switch is reported; the prompt still goes out on the default model.
                    configure(created, modelKey, thinkingLevel)
                }
            deliver(target, trimmed, attachments, echo = true)
            target
        } catch (error: Throwable) {
            reportError(error)
            null
        }
    }

    /**
     * Starts a session without waiting on the desktop. The chat opens on the
     * returned local id with the prompt already in it, while the session is
     * created, switched to `modelKey` and `thinkingLevel` and sent the attachments
     * and the prompt in the background; [MirrorState.resolve] then maps the local id
     * to the desktop's. `onFailure` runs when the prompt did not go out. Null when
     * there is no text.
     */
    fun startSession(
        text: String,
        place: ProjectScope.Target = ProjectScope.Conversations(),
        modelKey: String? = null,
        thinkingLevel: String? = null,
        attachments: List<PromptAttachment> = emptyList(),
        onFailure: () -> Unit = {},
    ): String? {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return null
        val localId = "local-session-${Random.nextLong().toULong().toString(36)}"
        val localAt = platform.now()
        // Assigned rather than dispatched: a local id has nothing to cache.
        var transcript = reducer.reduce(TranscriptState.Empty, TranscriptAction.History(emptyList(), RemoteSessionState(RemoteSessionStatus.Running)))
        transcript = reducer.reduce(transcript, TranscriptAction.LocalUser(trimmed, localAt, attachments.map { it.toTranscript() }))
        mutate { it.copy(transcripts = it.transcripts + (localId to transcript), startingSessions = it.startingSessions + localId) }
        rememberModel(ModelChoice(modelKey, thinkingLevel))
        scope.launch {
            var handedTo: String? = null
            try {
                val target = createSession(place)
                // Hand the chat over before anything is sent, so the desktop's events land in it.
                mutate { state ->
                    val moved = state.transcripts[localId]
                    state.copy(
                        transcripts = (state.transcripts - localId).let { if (moved != null) it + (target to moved) else it },
                        startedSessions = state.startedSessions + (localId to target),
                    )
                }
                handedTo = target
                configure(target, modelKey, thinkingLevel)
                deliver(target, trimmed, attachments, echo = false)
                freshSessions += target
            } catch (error: Throwable) {
                if (error is CancellationException) throw error
                val target = handedTo
                mutate { state ->
                    state.copy(
                        transcripts = state.transcripts - localId,
                        // A prompt that never reached the desktop leaves no local bubble or
                        // running state behind in the chat it was handed to.
                        startedSessions = if (target == null) state.startedSessions else state.startedSessions - localId,
                    )
                }
                if (target != null) withdrawLocalUser(target, trimmed, localAt)
                reportError(error)
                onFailure()
            } finally {
                mutate { it.copy(startingSessions = it.startingSessions - localId) }
            }
        }
        return localId
    }

    /** Takes back a prompt this phone showed optimistically when the desktop never accepted it. */
    private fun withdrawLocalUser(sessionId: String, text: String, at: Long) {
        val transcript = _state.value.transcript(sessionId)
        val shown =
            transcript.items.any {
                it is TranscriptItem.User && it.id.startsWith("local-user") && it.text == text && it.at == at
            }
        if (shown) dispatch(sessionId, TranscriptAction.WithdrawLocalUser(text, at, RemoteSessionState(RemoteSessionStatus.Idle)))
    }

    private suspend fun createSession(place: ProjectScope.Target): String {
        val payload =
            when (place) {
                is ProjectScope.Project -> buildJsonObject { put("projectCwd", place.cwd) }
                // The main workspace is what the desktop starts in without being told.
                is ProjectScope.Conversations -> place.spaceId.takeIf { it != MAIN_SPACE_ID }?.let { buildJsonObject { put("spaceId", it) } }
            }
        val created = requireLink().request(RemoteRequestMethod.SessionCreate, payload)
        val session =
            RemoteApi.readSessionSummary((created as? JsonObject)?.get("session"))
                ?: throw IllegalStateException("session.create returned no session")
        mutate { state -> state.copy(sessions = listOf(session) + state.sessions.filterNot { it.id == session.id }) }
        dispatch(session.id, TranscriptAction.History(emptyList(), RemoteSessionState(RemoteSessionStatus.Idle)))
        return session.id
    }

    /**
     * Uploads the attachments, then sends the prompt; `echo` shows it in the chat first.
     * The chat shows the prompt and a running turn at once, before any upload, so a slow
     * link does not look like a send that did nothing; when the prompt does not go out,
     * both are taken back.
     */
    private suspend fun deliver(target: String, text: String, attachments: List<PromptAttachment>, echo: Boolean) {
        val current = requireLink()
        val now = platform.now()
        val before = _state.value.transcript(target).sessionState
        val summary = _state.value.session(target)
        if (echo) dispatch(target, TranscriptAction.LocalUser(text, now, attachments.map { it.toTranscript() }))
        dispatch(target, TranscriptAction.State(RemoteSessionState(RemoteSessionStatus.Running)))
        val title = currentTitle(target, fallback = text)
        patchSession(target) { it.copy(status = RemoteSessionStatus.Running, preview = text, updatedAt = now, title = title) }
        try {
            val uploadIds =
                attachments.map { attachment ->
                    val uploaded = current.request(RemoteRequestMethod.SessionUpload, attachment.toJson(), target)
                    (uploaded as? JsonObject)?.string("uploadId") ?: throw IllegalStateException("session.upload returned no uploadId")
                }
            val payload =
                buildJsonObject {
                    put("text", text)
                    if (uploadIds.isNotEmpty()) put("attachments", JsonArray(uploadIds.map(::JsonPrimitive)))
                }
            current.request(RemoteRequestMethod.SessionPrompt, payload, target)
        } catch (error: Throwable) {
            if (echo) {
                dispatch(target, TranscriptAction.WithdrawLocalUser(text, now, before))
            } else {
                dispatch(target, TranscriptAction.State(before))
            }
            if (summary != null) patchSession(target) { summary }
            throw error
        }
    }

    /** Answers the desktop's question; false when it could not be delivered. */
    suspend fun respond(sessionId: String, requestId: String, answers: List<RemoteQuestionAnswer>, cancelled: Boolean = false): Boolean {
        return try {
            val payload =
                buildJsonObject {
                    put("requestId", requestId)
                    put("cancelled", cancelled)
                    put("answers", JsonArray(answers.map { it.toJson() }))
                }
            requireLink().request(RemoteRequestMethod.SessionRespond, payload, sessionId)
            dispatch(sessionId, TranscriptAction.QuestionResolved(requestId))
            // The desktop's next state may already be in, such as the end of the turn.
            patchSession(sessionId) { if (it.status == RemoteSessionStatus.WaitingInput) it.copy(status = RemoteSessionStatus.Running) else it }
            true
        } catch (error: Throwable) {
            reportError(error)
            false
        }
    }

    suspend fun abort(sessionId: String) {
        try {
            requireLink().request(RemoteRequestMethod.SessionAbort, sessionId = sessionId)
        } catch (error: Throwable) {
            reportError(error)
        }
    }

    suspend fun resync(sessionId: String) {
        dispatch(sessionId, TranscriptAction.Resync)
        openSession(sessionId)
        refreshSessions()
    }

    /** Renames the session on the desktop; the sidebar there shows the new title too. */
    suspend fun rename(sessionId: String, title: String): Boolean {
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return false
        return try {
            val result = requireLink().request(RemoteRequestMethod.SessionRename, buildJsonObject { put("title", trimmed) }, sessionId)
            adopt((result as? JsonObject)?.get("session"))
            true
        } catch (error: Throwable) {
            reportError(error)
            false
        }
    }

    /**
     * Pins or unpins the session, the same pin as the desktop sidebar's. The list
     * moves at once; the desktop's pin time replaces the phone's when it answers.
     */
    suspend fun setPinned(sessionId: String, pinned: Boolean): Boolean {
        val before = _state.value.session(sessionId)?.pinnedAt
        patchSession(sessionId) { it.copy(pinnedAt = if (pinned) platform.now() else null) }
        return try {
            val result = requireLink().request(RemoteRequestMethod.SessionPin, buildJsonObject { put("pinned", pinned) }, sessionId)
            adopt((result as? JsonObject)?.get("session"))
            true
        } catch (error: Throwable) {
            patchSession(sessionId) { it.copy(pinnedAt = before) }
            reportError(error)
            false
        }
    }

    /** Deletes the session on the desktop, and with it everything kept here. */
    suspend fun deleteSession(sessionId: String): Boolean =
        try {
            requireLink().request(RemoteRequestMethod.SessionDelete, sessionId = sessionId)
            mutate {
                it.copy(
                    sessions = it.sessions.filterNot { session -> session.id == sessionId },
                    transcripts = it.transcripts - sessionId,
                    models = it.models - sessionId,
                )
            }
            // Saving the list without it drops its cached transcript too.
            desktopKey?.let { platform.cache.saveSessions(it, _state.value.sessions) }
            true
        } catch (error: Throwable) {
            reportError(error)
            false
        }

    /** Takes the title and pin from a summary the desktop just returned; the status stays as the live events left it. */
    private fun adopt(value: JsonElement?) {
        val summary = RemoteApi.readSessionSummary(value) ?: return
        patchSession(summary.id) { it.copy(title = summary.title, pinnedAt = summary.pinnedAt) }
        desktopKey?.let { platform.cache.saveSessions(it, _state.value.sessions) }
    }

    private fun keepSessions(list: List<RemoteSessionSummary>) {
        mutate { it.copy(sessions = list, sessionsLoaded = true) }
        desktopKey?.let { platform.cache.saveSessions(it, list) }
    }

    fun setPreferences(update: (MirrorPreferences) -> MirrorPreferences) {
        val next = update(_state.value.preferences)
        mutate { it.copy(preferences = next) }
        platform.settings[PREFERENCES_KEY] = json.encodeToString(MirrorPreferences.serializer(), next)
    }

    fun clearError() {
        mutate { it.copy(lastError = null) }
    }

    private fun currentTitle(sessionId: String, fallback: String): String =
        _state.value.session(sessionId)?.title?.takeIf { it.isNotBlank() } ?: fallback.take(TITLE_FALLBACK_LENGTH)

    private fun <T> loadList(key: String, serializer: kotlinx.serialization.KSerializer<T>): List<T> =
        platform.settings.getStringOrNull(key)?.let { runCatching { json.decodeFromString(ListSerializer(serializer), it) }.getOrNull() }.orEmpty()

    private fun <T> saveList(key: String, serializer: kotlinx.serialization.KSerializer<T>, list: List<T>) {
        platform.settings[key] = json.encodeToString(ListSerializer(serializer), list)
    }

    companion object {
        const val PREFERENCES_KEY = "astravia.preferences"
        const val DEVICE_ID_KEY = "astravia.device.id"

        /** The computer the last unpairing left, whose sessions stay readable. */
        const val UNLINKED_KEY = "astravia.unlinkedDesktop"

        /** The computer whose plugin files are on this phone. */
        const val PROJECTS_KEY_PREFIX = "astravia.projects."
        const val SPACES_KEY_PREFIX = "astravia.spaces."
        const val MODELS_KEY_PREFIX = "astravia.models."

        /** Per desktop: each session's `updatedAt` when its chat was last synced to the phone. */
        const val SYNCED_KEY_PREFIX = "astravia.synced."
        const val LAST_MODEL_KEY_PREFIX = "astravia.lastModel."

        private const val SESSION_LIST_LIMIT = 200

        /** How many of the most recent sessions keep their whole chat on the phone. */
        const val RECENT_SYNC_LIMIT = 20
        private val syncedSerializer = MapSerializer(String.serializer(), Long.serializer())
        private const val TRANSCRIPT_SAVE_DELAY_MS = 400L
        private const val SEQUENCE_SAVE_DELAY_MS = 2_000L
        private const val TITLE_FALLBACK_LENGTH = 60
        private val json = Json { ignoreUnknownKeys = true }

        private fun decodePreferences(raw: String?): MirrorPreferences =
            raw?.let { runCatching { json.decodeFromString(MirrorPreferences.serializer(), it) }.getOrNull() } ?: MirrorPreferences()

        private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.jsonPrimitive?.content
    }
}
