package org.astravia.android.ui.work

import com.russhwolf.settings.MapSettings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import org.astravia.android.domain.remote.pairing.SettingsSecretStore
import org.astravia.android.data.remote.MemorySessionCache
import org.astravia.android.domain.remote.RemoteSessionState
import org.astravia.android.domain.remote.RemoteSessionStatus
import org.astravia.android.domain.remote.protocol.RemoteRequestMethod
import org.astravia.android.domain.work.DesktopMirror
import org.astravia.android.domain.work.FakeDesktop
import org.astravia.android.domain.work.MirrorPlatform
import org.astravia.android.domain.work.ModelChoice
import org.astravia.android.domain.work.ProjectScope
import org.astravia.android.domain.work.PromptDraft
import org.astravia.android.domain.work.eventually
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

@OptIn(ExperimentalCoroutinesApi::class)
class WorkViewModelTest {
    private val dispatcher = StandardTestDispatcher()

    @BeforeTest
    fun setUp() {
        Dispatchers.setMain(dispatcher)
    }

    @AfterTest
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private suspend fun TestScope.paired(): Pair<FakeDesktop, WorkViewModel> {
        val desktop = FakeDesktop(backgroundScope)
        desktop.handler = { request ->
            when (request.method) {
                RemoteRequestMethod.SessionList ->
                    respond(
                        request.requestId,
                        buildJsonObject {
                            putJsonArray("sessions") {
                                add(
                                    buildJsonObject {
                                        put("id", "s1")
                                        put("projectCwd", "/conv")
                                        put("title", "周报")
                                        put("updatedAt", 1)
                                        put("status", "idle")
                                    },
                                )
                            }
                        },
                    )
                RemoteRequestMethod.SessionConfigure ->
                    respond(request.requestId, buildJsonObject { putJsonObject("state") { put("status", "idle") } })
                RemoteRequestMethod.SessionCreate ->
                    respond(
                        request.requestId,
                        buildJsonObject {
                            putJsonObject("session") {
                                put("id", "s9")
                                put("projectCwd", "/conv")
                                put("title", "")
                                put("updatedAt", 2)
                                put("status", "idle")
                            }
                        },
                    )
                else -> respond(request.requestId, buildJsonObject {})
            }
        }
        val mirror =
            DesktopMirror(
                MirrorPlatform(MapSettings(), SettingsSecretStore(MapSettings()), MemorySessionCache(), desktop.createTransport, "Pixel", { testScheduler.currentTime }),
                backgroundScope,
            ).also { it.start() }
        assertTrue(mirror.pairWithCode(desktop.invite()))
        assertTrue(eventually { mirror.state.value.sessions.isNotEmpty() })
        return desktop to WorkViewModel(mirror)
    }

    private fun configures(desktop: FakeDesktop): List<JsonObject> =
        desktop.requests.filter { it.method == RemoteRequestMethod.SessionConfigure }.map { it.payload as JsonObject }

    @Test
    fun configureSendsOnlyWhatChanged() =
        runTest(dispatcher) {
            val (desktop, vm) = paired()
            val current = RemoteSessionState(RemoteSessionStatus.Idle, modelKey = "zai/glm-5", thinkingLevel = "high")

            vm.configure("s1", ModelChoice("zai/glm-5", "high"), current)
            assertTrue(eventually { true })
            assertTrue(configures(desktop).isEmpty(), "picking what is already set sends nothing")

            vm.configure("s1", ModelChoice("zai/glm-5", "max"), current)
            assertTrue(eventually { configures(desktop).size == 1 })
            assertEquals(setOf("thinkingLevel"), configures(desktop)[0].keys, "only the level changed")

            vm.configure("s1", ModelChoice("anthropic/fable", "high"), current)
            assertTrue(eventually { configures(desktop).size == 2 })
            val switched = configures(desktop)[1]
            assertEquals("anthropic/fable", switched["modelKey"]?.jsonPrimitive?.content)
            assertEquals("high", switched["thinkingLevel"]?.jsonPrimitive?.content, "a new model keeps the level the sheet showed")
        }

    @Test
    fun keepsADraftPerSessionAndPutsBackOneThatFailedToSend() =
        runTest(dispatcher) {
            val (desktop, vm) = paired()
            vm.setDraft("s1", PromptDraft("写周报"))
            vm.setDraft("s2", PromptDraft("另一个"))
            assertEquals("写周报", vm.drafts.value["s1"]?.text)
            assertEquals("另一个", vm.drafts.value["s2"]?.text)
            vm.setDraft("s2", PromptDraft(" "))
            assertEquals(" ", vm.drafts.value["s2"]?.text, "spaces being typed stay in the field")

            vm.send("s1", PromptDraft("写周报"))
            assertNull(vm.drafts.value["s1"], "the composer clears once the prompt is on its way")
            assertTrue(eventually { desktop.requests.any { it.method == RemoteRequestMethod.SessionPrompt } })

            desktop.reachable = false
            desktop.dropConnections()
            assertTrue(eventually { !vm.state.value.online })
            vm.send("s1", PromptDraft("断线时发的"))
            assertTrue(eventually { vm.drafts.value["s1"]?.text == "断线时发的" }, "a failed send is not lost")
            assertTrue(eventually { vm.state.value.lastError != null })
            vm.clearError()
            assertNull(vm.state.value.lastError)
            assertEquals(1, desktop.requests.count { it.method == RemoteRequestMethod.SessionPrompt })
            assertTrue((desktop.requests.first { it.method == RemoteRequestMethod.SessionPrompt }.payload as JsonObject)["attachments"] !is JsonArray)
        }

    @Test
    fun tappingSendAgainWhileThePromptIsOnItsWaySendsItOnce() =
        runTest(dispatcher) {
            val (desktop, vm) = paired()
            vm.setDraft("s1", PromptDraft("写周报"))
            vm.send("s1", PromptDraft("写周报"))
            vm.send("s1", PromptDraft("写周报"))
            vm.send("s1", PromptDraft("写周报"))
            assertNull(vm.drafts.value["s1"], "the composer clears at once")
            assertTrue(eventually { desktop.requests.any { it.method == RemoteRequestMethod.SessionPrompt } })
            assertTrue(eventually { true })
            assertEquals(1, desktop.requests.count { it.method == RemoteRequestMethod.SessionPrompt })

            vm.send("s1", PromptDraft("再来一条"))
            assertTrue(eventually { desktop.requests.count { it.method == RemoteRequestMethod.SessionPrompt } == 2 }, "once it went out, the next prompt can go")
        }

    @Test
    fun aChatStartedOnALocalIdClearsItsOwnDraftWhenSending() =
        runTest(dispatcher) {
            val (desktop, vm) = paired()
            val localId = vm.startSession(NewSessionStart(PromptDraft("开个头"), ProjectScope.Conversations(), ModelChoice(null, null))) {}
            assertTrue(localId != null)
            assertTrue(eventually { vm.state.value.resolve(localId!!) != localId && !vm.state.value.isStarting(localId) })

            vm.setDraft(localId!!, PromptDraft("接着说"))
            vm.send(localId, PromptDraft("接着说"))
            assertNull(vm.drafts.value[localId], "the draft kept under the chat's own id is the one cleared")
            assertTrue(eventually { desktop.requests.count { it.method == RemoteRequestMethod.SessionPrompt } == 2 })
            assertEquals(vm.state.value.resolve(localId), desktop.requests.last { it.method == RemoteRequestMethod.SessionPrompt }.sessionId)
        }

    @Test
    fun aStartThatFailsIsKeptOnceForNewSessionToPutBack() =
        runTest(dispatcher) {
            val desktop = FakeDesktop(backgroundScope)
            desktop.reachable = false
            val mirror =
                DesktopMirror(
                    MirrorPlatform(MapSettings(), SettingsSecretStore(MapSettings()), MemorySessionCache(), desktop.createTransport, "Pixel", { testScheduler.currentTime }),
                    backgroundScope,
                ).also { it.start() }
            val vm = WorkViewModel(mirror)
            vm.setDraft(WorkViewModel.NEW_SESSION_DRAFT, PromptDraft("你好"))
            val start = NewSessionStart(PromptDraft("你好"), ProjectScope.Project("/code/astravia"), ModelChoice("zai/glm-5", "max"))
            var failed = false

            val localId = vm.startSession(start) { failed = true }
            assertTrue(localId != null)
            assertNull(vm.drafts.value[WorkViewModel.NEW_SESSION_DRAFT], "New Session's composer clears once the chat opens")
            assertTrue(eventually { failed })
            assertEquals(start, vm.takeFailedStart())
            assertNull(vm.takeFailedStart(), "put back once, not every time New Session opens")
            assertNull(vm.startSession(start.copy(draft = PromptDraft("  "))) {})
        }

    @Test
    fun aSessionWhoseWorktreeWasDeletedIsNotOpenedAndCanBeDeleted() =
        runTest(dispatcher) {
            val desktop = FakeDesktop(backgroundScope)
            val sessions =
                mutableListOf(
                    summary("gone") { putJsonObject("worktree") { put("removed", true) } },
                    summary("branch") { putJsonObject("worktree") { put("branch", "feat/login") } },
                )
            desktop.handler = { request ->
                when (request.method) {
                    RemoteRequestMethod.SessionList -> respond(request.requestId, buildJsonObject { put("sessions", JsonArray(sessions)) })
                    RemoteRequestMethod.SessionDelete -> {
                        sessions.removeAll { it["id"]?.jsonPrimitive?.content == request.sessionId }
                        respond(request.requestId, buildJsonObject { put("deleted", true) })
                    }
                    else -> respond(request.requestId, buildJsonObject {})
                }
            }
            val mirror =
                DesktopMirror(
                    MirrorPlatform(MapSettings(), SettingsSecretStore(MapSettings()), MemorySessionCache(), desktop.createTransport, "Pixel", { testScheduler.currentTime }),
                    backgroundScope,
                ).also { it.start() }
            assertTrue(mirror.pairWithCode(desktop.invite()))
            assertTrue(eventually { mirror.state.value.sessions.size == 2 })
            val vm = WorkViewModel(mirror)

            assertTrue(vm.state.value.worktreeRemoved("gone"), "the chat is replaced by why it cannot open")
            assertFalse(vm.state.value.worktreeRemoved("branch"), "a worktree that still exists opens as any session")

            vm.delete("gone")
            assertTrue(eventually { vm.state.value.sessions.map { it.id } == listOf("branch") })
            assertTrue(desktop.requests.any { it.method == RemoteRequestMethod.SessionDelete && it.sessionId == "gone" })        }

    private fun summary(id: String, extra: JsonObjectBuilder.() -> Unit): JsonObject =
        buildJsonObject {
            put("id", id)
            put("projectCwd", "/code/astravia")
            put("title", id)
            put("updatedAt", 1)
            put("status", "idle")
            extra()
        }

    @Test
    fun unpairingKeepsTheSessionsAndTheDrafts() =
        runTest(dispatcher) {
            val (_, vm) = paired()
            vm.setDraft("s1", PromptDraft("写到一半"))
            vm.setPreferences { it.copy(haptics = false) }
            assertEquals(false, vm.state.value.preferences.haptics)

            vm.unpair()
            assertEquals(PromptDraft("写到一半"), vm.drafts.value["s1"], "nothing typed is lost")
            assertTrue(!vm.state.value.paired && vm.state.value.sessions.isNotEmpty())
        }
}
