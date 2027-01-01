package org.astravia.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.astravia.android.app.AppContainer
import org.astravia.android.app.ThemeMode
import org.astravia.android.domain.remote.normalizeRelayBaseUrl
import org.astravia.android.domain.remote.pairing.InviteCodeLookup
import org.astravia.android.domain.remote.pairing.InviteLookup
import org.astravia.android.domain.remote.pairing.PairingFailure
import org.astravia.android.domain.remote.pairing.PairingPhase
import org.astravia.android.domain.remote.parsePairingInvite
import org.astravia.android.domain.remote.protocol.InviteCode
import org.astravia.android.domain.work.DesktopOverview
import org.astravia.android.domain.work.NotificationPrefs
import org.astravia.android.domain.work.ProjectScope
import org.astravia.android.resources.Res
import org.astravia.android.resources.invalid_pairing_invite
import org.astravia.android.resources.invalid_pairing_invite_hint
import org.astravia.android.resources.pair_failed_rejected
import org.astravia.android.resources.pair_failed_unauthorized
import org.astravia.android.resources.pair_failed_unreachable
import org.astravia.android.resources.pair_invite_not_found
import org.astravia.android.resources.pair_invite_unreachable
import org.astravia.android.resources.pair_invite_wrong_password
import org.astravia.android.resources.pair_manual_invalid
import org.astravia.android.resources.remote_connect_failed
import org.astravia.android.ui.i18n.UiText
import org.astravia.android.ui.i18n.uiText
import org.astravia.android.ui.navigation.HomePage
import org.astravia.android.ui.navigation.Slot

/** Why a pairing failed, worded for the phone's language. */
data class PairingError(val title: UiText, val message: UiText)

/**
 * Navigation as the iPhone app's `Router` has it: one session in the root slot, and
 * Home as a drawer over it with its own stack of pages, kept while the drawer is shut
 * so it reopens where it was left. Pairing is a sheet over whatever is showing.
 */
data class AppUiState(
    val slot: Slot = Slot.NewSession(),
    val drawerOpen: Boolean = false,
    val homePath: List<HomePage> = emptyList(),
    val showPairing: Boolean = false,
    /** The computer's screen, full size over everything. */
    val showRemote: Boolean = false,
    val themeMode: ThemeMode = ThemeMode.Light,
    /** Keeping the desktop link up in the background to notify about sessions. */
    val backgroundLink: Boolean = false,
    /** Which session news becomes a notification. */
    val notifications: NotificationPrefs = NotificationPrefs(),
    /** A pairing is under way. */
    val remoteConnecting: Boolean = false,
    /** Why the last pairing failed, shown on the pairing sheet until the next attempt. */
    val pairingError: PairingError? = null,
    /** Why the last connection code led nowhere, so its page can go back to the step to fix. */
    val inviteFailure: InviteLookup? = null,
    /** Every paired computer, including the ones staying connected behind the active one. */
    val desktops: List<DesktopOverview> = emptyList(),
) {
    /** Whether Back has somewhere to go inside the app; otherwise it leaves. */
    val backEnabled: Boolean
        get() = showRemote || drawerOpen || slot is Slot.Session

    /** The same while Home stays beside the slot, where only its pages and the remote screen go back. */
    val backEnabledBeside: Boolean
        get() = showRemote || homePath.isNotEmpty()
}

class AppViewModel(
    private val container: AppContainer,
    private val inviteCodes: InviteCodeLookup = InviteCodeLookup(),
) : ViewModel() {
    private val _state = MutableStateFlow(AppUiState(themeMode = container.preferences.themeMode.value))
    val state: StateFlow<AppUiState> = _state.asStateFlow()
    private var sessionAfterDesktopSwitch: String? = null

    init {
        viewModelScope.launch {
            container.preferences.themeMode.collect { mode -> _state.update { it.copy(themeMode = mode) } }
        }
        viewModelScope.launch {
            container.preferences.backgroundLink.collect { on -> _state.update { it.copy(backgroundLink = on) } }
        }
        viewModelScope.launch {
            container.preferences.notifications.collect { prefs -> _state.update { it.copy(notifications = prefs) } }
        }
        // Nothing left to show (never paired): back to the start. An unpairing keeps the
        // sessions readable, so the screen the user is on stays.
        viewModelScope.launch {
            container.activeState.map { it.paired || it.unlinked != null }.distinctUntilChanged().collect { shown -> if (!shown) reset() }
        }
        viewModelScope.launch {
            container.desktops.collect { list -> _state.update { it.copy(desktops = list) } }
        }
        viewModelScope.launch {
            var lastCurrent: String? = null
            container.desktops
                .map { list -> list.firstOrNull { it.current }?.id }
                .distinctUntilChanged()
                .collect { current ->
                    val changed = lastCurrent != null && current != null && current != lastCurrent
                    val pending =
                        if (current != null && (changed || lastCurrent == null)) {
                            sessionAfterDesktopSwitch.also { if (it != null) sessionAfterDesktopSwitch = null }
                        } else {
                            null
                        }
                    if (changed || pending != null) {
                        _state.update {
                            it.copy(
                                slot = pending?.let { sessionId -> Slot.Session(sessionId) } ?: Slot.NewSession(),
                                showRemote = false,
                                drawerOpen = if (pending != null) false else it.drawerOpen,
                                homePath = if (pending != null) emptyList() else it.homePath,
                            )
                        }
                    }
                    lastCurrent = current
                }
        }
        container.start()
    }

    fun setThemeMode(mode: ThemeMode) = container.preferences.setThemeMode(mode)

    fun setBackgroundLink(enabled: Boolean) = container.preferences.setBackgroundLink(enabled)

    fun setNotifications(update: (NotificationPrefs) -> NotificationPrefs) = container.preferences.setNotifications(update)

    // Computers

    /** Opens a notification's session on its own computer, switching when needed. */
    fun openSessionFromNotification(desktopKey: String?, sessionId: String) {
        val desktops = container.desktops.value
        val current = desktops.firstOrNull { it.current }?.id
        if (desktopKey != null && desktopKey != current && desktops.any { it.id == desktopKey }) {
            sessionAfterDesktopSwitch = sessionId
            container.selectDesktop(desktopKey)
            return
        }
        show(sessionId)
    }

    /** Shows another paired computer's sessions; the previous one stays connected. */
    fun selectDesktop(key: String) {
        if (_state.value.desktops.firstOrNull { it.current }?.id == key) return
        container.selectDesktop(key)
    }

    /** Forgets one paired computer, switching to another when it was the active one. */
    fun unpairDesktop(key: String) {
        val wasCurrent = _state.value.desktops.firstOrNull { it.current }?.id == key
        container.unpairDesktop(key)
        if (wasCurrent) _state.update { it.copy(slot = Slot.NewSession(), showRemote = false) }
    }

    // Drawer and slot

    fun openDrawer() = _state.update { it.copy(drawerOpen = true) }

    fun closeDrawer() = _state.update { it.copy(drawerOpen = false) }

    /** A blank New Session in the slot, starting at `target`. */
    fun startNewSession(target: ProjectScope.Target = ProjectScope.Conversations()) = fill(Slot.NewSession(target))

    /** Puts `sessionId`'s chat in the slot. */
    fun show(sessionId: String) = fill(Slot.Session(sessionId))

    /** Back to New Session with what was typed, unless the user already left `sessionId`'s chat. */
    fun returnToNewSession(sessionId: String, target: ProjectScope.Target) {
        if (_state.value.slot == Slot.Session(sessionId)) _state.update { it.copy(slot = Slot.NewSession(target)) }
    }

    /** The slot changes at once, under the drawer as it slides away. */
    private fun fill(next: Slot) = _state.update { it.copy(slot = next, drawerOpen = false) }

    fun openRemote() = _state.update { it.copy(showRemote = true) }

    fun closeRemote() = _state.update { it.copy(showRemote = false) }

    /** Home's own session list, from outside the app: over whatever page or screen was left open. */
    fun showAllSessions() = _state.update { it.copy(showRemote = false, homePath = emptyList(), drawerOpen = true) }

    fun push(page: HomePage) = _state.update { it.copy(homePath = it.homePath + page, drawerOpen = true) }

    fun pop() = _state.update { it.copy(homePath = it.homePath.dropLast(1)) }

    /**
     * Back walks Home's pages, then shuts the drawer; from a chat it opens Home, the
     * chat's parent. From Home's first page and from New Session it leaves the app.
     */
    fun handleBack(beside: Boolean = false) {
        val state = _state.value
        if (beside) {
            // Home is not a drawer then: Back only closes what is over it.
            if (state.showRemote) closeRemote() else if (state.homePath.isNotEmpty()) pop()
            return
        }
        when {
            state.showRemote -> closeRemote()
            state.drawerOpen && state.homePath.isNotEmpty() -> pop()
            state.drawerOpen -> closeDrawer()
            state.slot is Slot.Session -> openDrawer()
        }
    }

    private fun reset() =
        _state.update { it.copy(slot = Slot.NewSession(), homePath = emptyList(), drawerOpen = false, showRemote = false) }

    // Pairing

    fun openPairing() = _state.update { it.copy(showPairing = true, pairingError = null) }

    /** Closing the sheet stops a pairing still under way. */
    fun closePairing() {
        container.mirror.cancelPairing()
        _state.update { it.copy(showPairing = false, pairingError = null) }
    }

    /** A `astravia://pair` link from outside the app: checked before anything goes on the network. */
    fun handlePairingInvite(target: String) {
        _state.update { it.copy(showPairing = true) }
        if (InviteCode.parseQr(target) == null && parsePairingInvite(target) == null) {
            _state.update { it.copy(pairingError = pairingError(PairingFailure.InvalidCode)) }
            return
        }
        connectDesktop(target)
    }

    /**
     * Pairs with the desktop in a scanned code: a whole pairing link, or just a connection
     * code and password (ADR-0138), which is then looked up on the relay.
     */
    fun connectDesktop(target: String) {
        val qr = InviteCode.parseQr(target) ?: return pair { container.mirror.pairWithCode(target) }
        connectDesktopWithCode(qr.code, qr.password, qr.relayBaseUrl)
    }

    /** Pairs with the desktop at a typed `host:port`; the computer shows a code to allow. */
    fun connectDesktopManually(endpoint: String) = pair { container.mirror.pairManually(endpoint) }

    /**
     * Pairs with the desktop whose invite waits on the relay under a connection code
     * (ADR-0136); from there it is the same as scanning its QR code.
     */
    fun connectDesktopWithCode(code: String, password: String, relayBaseUrl: String? = null) =
        pair {
            // A bare host name is taken to mean the secure WebSocket address. Nothing typed:
            // the default relay, then the earlier ones a desktop not yet updated still uses.
            val relays =
                relayBaseUrl?.let { normalizeRelayBaseUrl(it) ?: normalizeRelayBaseUrl("wss://$it") }?.let(::listOf)
                    ?: (listOf(InviteCode.DEFAULT_RELAY_BASE_URL) + InviteCode.LEGACY_RELAY_BASE_URLS)
            when (val found = inviteCodes.lookup(code, password, relays)) {
                is InviteLookup.Found -> container.mirror.pairWithCode(found.uri)
                else -> {
                    _state.update { it.copy(pairingError = inviteError(found), inviteFailure = found) }
                    false
                }
            }
        }

    /** One pairing at a time; success closes the sheet, a failure says why, a cancelled one says nothing. */
    private fun pair(connect: suspend () -> Boolean) {
        if (_state.value.remoteConnecting) return
        _state.update { it.copy(remoteConnecting = true, pairingError = null, inviteFailure = null) }
        viewModelScope.launch {
            try {
                val paired =
                    try {
                        connect()
                    } catch (error: CancellationException) {
                        throw error
                    } catch (_: Throwable) {
                        _state.update { it.copy(pairingError = pairingError(PairingFailure.Unreachable)) }
                        return@launch
                    }
                if (paired) {
                    container.mirror.refreshLink()
                    _state.update { it.copy(showPairing = false) }
                } else {
                    val failure = (container.activeState.value.pairing as? PairingPhase.Failed)?.reason
                    // A code that led nowhere already said why; an earlier failure must not replace it.
                    if (failure != null && _state.value.pairingError == null) _state.update { it.copy(pairingError = pairingError(failure)) }
                }
            } finally {
                _state.update { it.copy(remoteConnecting = false) }
            }
        }
    }

    companion object {
        fun inviteError(lookup: InviteLookup): PairingError =
            PairingError(
                uiText(Res.string.remote_connect_failed),
                uiText(
                    when (lookup) {
                        InviteLookup.WrongPassword -> Res.string.pair_invite_wrong_password
                        InviteLookup.NotFound -> Res.string.pair_invite_not_found
                        else -> Res.string.pair_invite_unreachable
                    },
                ),
            )

        fun pairingError(reason: PairingFailure): PairingError =
            if (reason == PairingFailure.InvalidCode) {
                PairingError(uiText(Res.string.invalid_pairing_invite), uiText(Res.string.invalid_pairing_invite_hint))
            } else {
                val message =
                    when (reason) {
                        PairingFailure.Rejected -> Res.string.pair_failed_rejected
                        PairingFailure.Unauthorized -> Res.string.pair_failed_unauthorized
                        PairingFailure.InvalidEndpoint -> Res.string.pair_manual_invalid
                        else -> Res.string.pair_failed_unreachable
                    }
                PairingError(uiText(Res.string.remote_connect_failed), uiText(message))
            }
    }
}
