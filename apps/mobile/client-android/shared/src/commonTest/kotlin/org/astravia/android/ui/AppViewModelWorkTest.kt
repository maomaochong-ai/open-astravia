package org.astravia.android.ui

import com.russhwolf.settings.MapSettings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.astravia.android.app.AppContainer
import org.astravia.android.app.AppPreferences
import org.astravia.android.app.ThemeMode
import org.astravia.android.domain.remote.pairing.InviteCodeLookup
import org.astravia.android.domain.remote.pairing.PairingFailure
import org.astravia.android.domain.remote.protocol.InviteCode
import org.astravia.android.domain.work.ProjectScope
import org.astravia.android.resources.Res
import org.astravia.android.resources.invalid_pairing_invite
import org.astravia.android.resources.pair_invite_not_found
import org.astravia.android.resources.pair_failed_rejected
import org.astravia.android.ui.i18n.UiText
import org.astravia.android.ui.navigation.HomePage
import org.astravia.android.ui.navigation.Slot
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

@OptIn(ExperimentalCoroutinesApi::class)
class AppViewModelWorkTest {
    private val dispatcher = StandardTestDispatcher()

    @BeforeTest
    fun setUp() {
        Dispatchers.setMain(dispatcher)
    }

    @AfterTest
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun viewModel(preferences: AppPreferences = AppPreferences(MapSettings())) =
        AppViewModel(AppContainer(preferences = preferences, mirror = unpairedMirror()))

    @Test
    fun theAppOpensOnNewSessionWhereBackLeaves() =
        runTest(dispatcher) {
            val vm = viewModel()
            advanceUntilIdle()
            assertEquals(Slot.NewSession(), vm.state.value.slot)
            assertFalse(vm.state.value.drawerOpen)
            assertFalse(vm.state.value.backEnabled)
        }

    @Test
    fun openingASessionFillsTheSlotAndPutsHomeAway() =
        runTest(dispatcher) {
            val vm = viewModel()
            advanceUntilIdle()
            vm.openDrawer()
            vm.show("s1")
            assertEquals(Slot.Session("s1"), vm.state.value.slot)
            assertFalse(vm.state.value.drawerOpen)
        }

    @Test
    fun backFromAChatOpensHomeThenShutsIt() =
        runTest(dispatcher) {
            val vm = viewModel()
            advanceUntilIdle()
            vm.show("s1")
            assertTrue(vm.state.value.backEnabled)

            vm.handleBack()
            assertTrue(vm.state.value.drawerOpen, "Home is the chat's parent")
            vm.handleBack()
            assertFalse(vm.state.value.drawerOpen)
            assertEquals(Slot.Session("s1"), vm.state.value.slot, "the chat is still there under Home")
        }

    @Test
    fun homesPagesStackAndBackWalksThemBeforeShuttingHome() =
        runTest(dispatcher) {
            val vm = viewModel()
            advanceUntilIdle()
            vm.push(HomePage.Project("/code/app"))
            vm.push(HomePage.Settings)
            assertTrue(vm.state.value.drawerOpen)
            assertEquals(listOf(HomePage.Project("/code/app"), HomePage.Settings), vm.state.value.homePath)

            vm.handleBack()
            assertEquals(listOf<HomePage>(HomePage.Project("/code/app")), vm.state.value.homePath)
            vm.closeDrawer()
            assertEquals(listOf<HomePage>(HomePage.Project("/code/app")), vm.state.value.homePath, "Home reopens where it was left")
        }

    @Test
    fun newSessionInAProjectAndAFailedStartReturnsToNewSession() =
        runTest(dispatcher) {
            val vm = viewModel()
            advanceUntilIdle()
            vm.startNewSession(ProjectScope.Project("/code/astravia"))
            assertEquals(Slot.NewSession(ProjectScope.Project("/code/astravia")), vm.state.value.slot)

            vm.show("local-1")
            vm.returnToNewSession("local-1", ProjectScope.Project("/code/astravia"))
            assertEquals(Slot.NewSession(ProjectScope.Project("/code/astravia")), vm.state.value.slot)

            vm.show("s2")
            vm.returnToNewSession("local-1", ProjectScope.Conversations())
            assertEquals(Slot.Session("s2"), vm.state.value.slot, "a user who already left that chat stays where they are")
        }

    @Test
    fun theBoardMakesWayForTheSessionItOpensAndLeadsToHomesWholeList() =
        runTest(dispatcher) {
            val vm = viewModel()
            advanceUntilIdle()
            vm.openBoard()
            vm.show("s1")
            assertFalse(vm.state.value.showBoard)
            assertEquals(Slot.Session("s1"), vm.state.value.slot)

            vm.push(HomePage.Settings)
            vm.closeDrawer()
            vm.openBoard()
            vm.showAllSessions()
            assertFalse(vm.state.value.showBoard)
            assertTrue(vm.state.value.drawerOpen)
            assertEquals(emptyList(), vm.state.value.homePath, "all sessions is Home's own list, not the page left open")
        }

    @Test
    fun backClosesTheComputersScreenFirst() =
        runTest(dispatcher) {
            val vm = viewModel()
            advanceUntilIdle()
            vm.openDrawer()
            vm.openRemote()
            assertTrue(vm.state.value.backEnabled)
            vm.handleBack()
            assertFalse(vm.state.value.showRemote)
            assertTrue(vm.state.value.drawerOpen, "Home is still where the screen was opened from")
        }

    @Test
    fun besideTheSlotBackOnlyClosesWhatIsOverHome() =
        runTest(dispatcher) {
            val vm = viewModel()
            advanceUntilIdle()
            vm.show("s1")
            assertFalse(vm.state.value.backEnabledBeside, "a chat beside Home has nothing to go back to")
            vm.push(HomePage.Settings)
            vm.openRemote()
            vm.handleBack(beside = true)
            assertFalse(vm.state.value.showRemote)
            vm.handleBack(beside = true)
            assertEquals(emptyList(), vm.state.value.homePath)
            assertEquals(Slot.Session("s1"), vm.state.value.slot)
        }

    @Test
    fun theThemeChoiceIsKept() =
        runTest(dispatcher) {
            val preferences = AppPreferences(MapSettings())
            val vm = viewModel(preferences)
            vm.setThemeMode(ThemeMode.Dark)
            advanceUntilIdle()
            assertEquals(ThemeMode.Dark, vm.state.value.themeMode)
            assertEquals(ThemeMode.Dark, preferences.themeMode.value)
        }

    @Test
    fun anInvalidPairingLinkOpensPairingWithTheReasonAndNoNetworkAccess() =
        runTest(dispatcher) {
            val vm = viewModel()
            advanceUntilIdle()
            vm.handlePairingInvite("astravia://pair?nonsense")
            advanceUntilIdle()
            assertTrue(vm.state.value.showPairing)
            assertEquals(UiText.Resource(Res.string.invalid_pairing_invite), vm.state.value.pairingError?.title)
            assertFalse(vm.state.value.remoteConnecting)

            vm.closePairing()
            assertFalse(vm.state.value.showPairing)
            assertEquals(null, vm.state.value.pairingError, "the next attempt starts clean")
        }

    @Test
    fun aScannedCodeOnlyQrCodeIsLookedUpOnTheRelayItNames() =
        runTest(dispatcher) {
            val asked = mutableListOf<String>()
            val vm = AppViewModel(AppContainer(preferences = AppPreferences(MapSettings()), mirror = unpairedMirror()), InviteCodeLookup { url -> asked += url; 404 to "" })
            advanceUntilIdle()

            vm.connectDesktop("ASTRAVIA://PAIR/K7Q29MXD/482913")
            advanceUntilIdle()
            assertEquals(
                (listOf(InviteCode.DEFAULT_RELAY_BASE_URL) + InviteCode.LEGACY_RELAY_BASE_URLS).map { InviteCode.boxUrl(it, "K7Q29MXD") },
                asked,
            )
            assertEquals(UiText.Resource(Res.string.pair_invite_not_found), vm.state.value.pairingError?.message)

            // Opened from the camera: the link is checked, then looked up on the desktop's own relay.
            vm.handlePairingInvite("ASTRAVIA://PAIR/K7Q29MXD/482913?relay=wss%3A%2F%2Frelay.mine.test")
            advanceUntilIdle()
            assertEquals(InviteCode.boxUrl("wss://relay.mine.test", "K7Q29MXD"), asked.last())
        }

    @Test
    fun pairingFailuresAreWordedByTheirReason() {
        assertEquals(UiText.Resource(Res.string.pair_failed_rejected), AppViewModel.pairingError(PairingFailure.Rejected).message)
        assertEquals(UiText.Resource(Res.string.invalid_pairing_invite), AppViewModel.pairingError(PairingFailure.InvalidCode).title)
    }
}
