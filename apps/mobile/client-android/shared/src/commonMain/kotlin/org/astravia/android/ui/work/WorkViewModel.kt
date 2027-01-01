package org.astravia.android.ui.work

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.astravia.android.domain.pluginviews.PluginViewSource
import org.astravia.android.domain.remote.RemoteFileInfo
import org.astravia.android.domain.remote.RemoteQuestionAnswer
import org.astravia.android.domain.remote.RemoteSessionState
import org.astravia.android.domain.work.DesktopMirror
import org.astravia.android.domain.work.MirrorPreferences
import org.astravia.android.domain.work.MirrorState
import org.astravia.android.domain.work.ModelChoice
import org.astravia.android.domain.work.ProjectScope
import org.astravia.android.domain.work.PromptDraft
import org.astravia.android.domain.work.SessionFilter

/** New Session's choices, kept to put back if starting the session fails. */
data class NewSessionStart(
    val draft: PromptDraft,
    val target: ProjectScope.Target,
    val modelChoice: ModelChoice,
)

/** What the desktop screens can ask for; the view model runs each on the mirror. */
interface WorkActions {
    fun open(sessionId: String)

    fun send(sessionId: String, draft: PromptDraft)

    fun stop(sessionId: String)

    fun resync(sessionId: String)

    fun rename(sessionId: String, title: String)

    fun setPinned(sessionId: String, pinned: Boolean)

    fun delete(sessionId: String)

    /** Sends what changed between the session's state and the sheet's `next`. */
    fun configure(sessionId: String, next: ModelChoice, current: RemoteSessionState)

    fun setDraft(sessionId: String, draft: PromptDraft)

    /** Refreshes the skills a prompt in `cwd` may reference (ADR-0137). */
    fun loadSkills(cwd: String?) {}

    /** The session's files on the desktop (ADR-0139); null where they cannot be read. */
    fun files(sessionId: String): FileSource? = null

    /** What the session's plugin view cards need (ADR-0173); null where the phone keeps no plugin files. */
    fun pluginViewSource(sessionId: String): PluginViewSource? = null

    /** Answers the question the desktop is waiting on, or cancels it. */
    fun respond(sessionId: String, requestId: String, answers: List<RemoteQuestionAnswer>, cancelled: Boolean = false)

    fun clearError()
}

/**
 * The desktop screens' view of [DesktopMirror]: its state, the composer drafts
 * (kept per session, so leaving a chat does not lose what was typed), and the
 * actions, each run on the view model's main-thread scope like the mirror itself.
 */
class WorkViewModel(
    private val mirrorProvider: () -> DesktopMirror,
    activeState: StateFlow<MirrorState>,
) : ViewModel(), WorkActions {
    constructor(mirror: DesktopMirror) : this({ mirror }, mirror.state)

    private val mirror: DesktopMirror
        get() = mirrorProvider()

    val state: StateFlow<MirrorState> = activeState

    private val _drafts = MutableStateFlow<Map<String, PromptDraft>>(emptyMap())
    val drafts: StateFlow<Map<String, PromptDraft>> = _drafts.asStateFlow()

    private val _filter = MutableStateFlow(SessionFilter())
    val filter: StateFlow<SessionFilter> = _filter.asStateFlow()

    fun setFilter(filter: SessionFilter) {
        _filter.value = filter
    }

    /** Pull to refresh: the session list, then the projects it is filtered by. */
    suspend fun refresh() {
        mirror.refreshSessions()
    }

    /** The desktop's projects, including those the phone has no session for yet. */
    suspend fun refreshProjects() {
        mirror.refreshProjects()
    }

    fun reconnect() {
        mirror.refreshLink()
    }

    /** The remote screen opened or closed; the desktop captures only in between. */
    fun setScreenOpen(open: Boolean) {
        mirror.setScreenOpen(open)
    }

    fun setPreferences(update: (MirrorPreferences) -> MirrorPreferences) {
        mirror.setPreferences(update)
    }

    /** Stops a pairing that waits for the computer's approval. */
    fun cancelPairing() {
        mirror.cancelPairing()
    }

    /** Forgets the computer: its credential, and everything cached from it on this phone. */
    /** Unpairs; what was being typed stays too, for when this computer is paired again. */
    fun unpair() = mirror.unpair()

    private var failedStart: NewSessionStart? = null

    /** What New Session had when its start failed, once; it opens again with it. */
    fun takeFailedStart(): NewSessionStart? = failedStart.also { failedStart = null }

    /** Readies New Session: the projects to start in and the models to start with. */
    suspend fun prepareNewSession() {
        mirror.refreshProjects()
        mirror.loadNewSessionModels()
    }

    /**
     * Opens the chat at once on a local id while the desktop creates the session
     * behind it; `onFailure` runs when the prompt did not go out. Null when there is no text.
     */
    fun startSession(start: NewSessionStart, onFailure: () -> Unit): String? {
        val id =
            mirror.startSession(
                text = start.draft.promptText,
                place = start.target,
                modelKey = start.modelChoice.modelKey,
                thinkingLevel = start.modelChoice.thinkingLevel,
                attachments = start.draft.attachments,
                onFailure = {
                    failedStart = start
                    onFailure()
                },
            ) ?: return null
        setDraft(NEW_SESSION_DRAFT, PromptDraft())
        return id
    }

    companion object {
        /** New Session's composer draft, kept like a chat's. */
        const val NEW_SESSION_DRAFT = "new-session"
    }

    override fun open(sessionId: String) {
        viewModelScope.launch {
            mirror.openSession(sessionId)
            mirror.loadModels(sessionId)
        }
    }

    /** Chats whose prompt is still on its way; another tap on send waits for it. */
    private val sending = mutableSetOf<String>()

    /**
     * `sessionId` is the chat's own id, the one its draft is kept under; a chat opened
     * on a local id is sent to the desktop session it became.
     */
    override fun send(sessionId: String, draft: PromptDraft) {
        if (!draft.canSend || !sending.add(sessionId)) return
        setDraft(sessionId, PromptDraft())
        viewModelScope.launch {
            try {
                val target = mirror.state.value.resolve(sessionId)
                // Put back what was typed so a failed send is not lost, unless something new was typed meanwhile.
                if (mirror.sendPrompt(target, draft.promptText, attachments = draft.attachments) == null && _drafts.value[sessionId] == null) {
                    setDraft(sessionId, draft)
                }
            } finally {
                sending.remove(sessionId)
            }
        }
    }

    override fun stop(sessionId: String) {
        viewModelScope.launch { mirror.abort(sessionId) }
    }

    override fun resync(sessionId: String) {
        viewModelScope.launch { mirror.resync(sessionId) }
    }

    override fun rename(sessionId: String, title: String) {
        viewModelScope.launch { mirror.rename(sessionId, title) }
    }

    override fun setPinned(sessionId: String, pinned: Boolean) {
        viewModelScope.launch { mirror.setPinned(sessionId, pinned) }
    }

    override fun delete(sessionId: String) {
        viewModelScope.launch { mirror.deleteSession(sessionId) }
    }

    /**
     * A new model is sent with the level the sheet kept for it, so the desktop
     * does not fall back to that model's default under the sheet.
     */
    override fun configure(sessionId: String, next: ModelChoice, current: RemoteSessionState) {
        val modelChanged = next.modelKey != current.modelKey
        val modelKey = if (modelChanged) next.modelKey else null
        val level = if (modelChanged || next.thinkingLevel != current.thinkingLevel) next.thinkingLevel else null
        if (modelKey == null && level == null) return
        viewModelScope.launch { mirror.configure(sessionId, modelKey, level) }
    }

    override fun setDraft(sessionId: String, draft: PromptDraft) {
        _drafts.update { if (draft.text.isEmpty() && draft.attachments.isEmpty() && draft.skills.isEmpty()) it - sessionId else it + (sessionId to draft) }
    }

    override fun files(sessionId: String): FileSource =
        object : FileSource {
            private val target: String
                get() = mirror.state.value.resolve(sessionId)

            override suspend fun list(path: String) = mirror.listFiles(target, path)

            override suspend fun stat(href: String) = mirror.statFile(target, href)

            override suspend fun read(info: RemoteFileInfo) = mirror.readFile(target, info)
        }

    override fun pluginViewSource(sessionId: String): PluginViewSource? = mirror.pluginViewSource(sessionId)

    override fun loadSkills(cwd: String?) {
        viewModelScope.launch { mirror.loadSkills(cwd) }
    }

    override fun respond(sessionId: String, requestId: String, answers: List<RemoteQuestionAnswer>, cancelled: Boolean) {
        viewModelScope.launch { mirror.respond(sessionId, requestId, answers, cancelled) }
    }

    override fun clearError() {
        mirror.clearError()
    }
}
