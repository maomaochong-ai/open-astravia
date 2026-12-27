package org.astravia.android.ui.work

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.test.espresso.Espresso
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.runner.RunWith
import org.astravia.android.app.ThemeMode
import org.astravia.android.domain.remote.AssistantTurn
import org.astravia.android.domain.remote.RemoteDeviceStatus
import org.astravia.android.domain.remote.RemoteFileEntry
import org.astravia.android.domain.remote.RemoteFileInfo
import org.astravia.android.domain.remote.RemoteModelOption
import org.astravia.android.domain.remote.RemoteQuestionAnswer
import org.astravia.android.domain.remote.RemoteSessionState
import org.astravia.android.domain.remote.RemoteQuestionRequest
import org.astravia.android.domain.remote.RemoteQuestionOption
import org.astravia.android.domain.remote.RemoteQuestionItem
import org.astravia.android.domain.remote.RemoteSessionStatus
import org.astravia.android.domain.remote.RemoteSessionSummary
import org.astravia.android.domain.remote.ToolCard
import org.astravia.android.domain.remote.ToolCardStatus
import org.astravia.android.domain.remote.TranscriptItem
import org.astravia.android.domain.remote.TranscriptState
import org.astravia.android.domain.remote.link.LinkSnapshot
import org.astravia.android.domain.remote.link.LinkStatus
import org.astravia.android.domain.work.FileContent
import org.astravia.android.domain.work.MirrorState
import org.astravia.android.domain.work.ModelChoice
import org.astravia.android.domain.work.PromptDraft
import org.astravia.android.resources.Res
import org.astravia.android.resources.chat_question_title
import org.astravia.android.resources.chat_model
import org.astravia.android.resources.chat_resync
import org.astravia.android.resources.chat_steps_done
import org.astravia.android.resources.files_empty
import org.astravia.android.resources.files_title
import org.astravia.android.resources.session_pin
import org.astravia.android.resources.session_rename
import org.astravia.android.ui.str
import org.astravia.android.ui.theme.AstraviaTheme
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@RunWith(AndroidJUnit4::class)
class SessionScreenTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private fun buttonIsLeftOf(leftTag: String, rightTag: String): Boolean {
        val left = composeRule.onNodeWithTag(leftTag).getUnclippedBoundsInRoot()
        val right = composeRule.onNodeWithTag(rightTag).getUnclippedBoundsInRoot()
        return left.right <= right.left
    }

    private fun buttonIsInside(innerTag: String, outerTag: String): Boolean {
        val inner = composeRule.onNodeWithTag(innerTag).getUnclippedBoundsInRoot()
        val outer = composeRule.onNodeWithTag(outerTag).getUnclippedBoundsInRoot()
        return inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom
    }

    private class RecordingActions : WorkActions {
        val calls = mutableListOf<String>()
        var drafts = mapOf<String, PromptDraft>()

        override fun open(sessionId: String) {
            calls += "open $sessionId"
        }

        override fun send(sessionId: String, draft: PromptDraft) {
            calls += "send $sessionId ${draft.text}"
        }

        override fun stop(sessionId: String) {
            calls += "stop $sessionId"
        }

        override fun resync(sessionId: String) {
            calls += "resync $sessionId"
        }

        override fun rename(sessionId: String, title: String) {
            calls += "rename $sessionId $title"
        }

        override fun setPinned(sessionId: String, pinned: Boolean) {
            calls += "pin $sessionId $pinned"
        }

        override fun delete(sessionId: String) {
            calls += "delete $sessionId"
        }

        override fun configure(sessionId: String, next: ModelChoice, current: RemoteSessionState) {
            calls += "configure $sessionId ${next.modelKey} ${next.thinkingLevel}"
        }

        override fun setDraft(sessionId: String, draft: PromptDraft) {
            drafts = drafts + (sessionId to draft)
        }

        override fun respond(sessionId: String, requestId: String, answers: List<RemoteQuestionAnswer>, cancelled: Boolean) {
            calls += "respond $sessionId $requestId ${answers.joinToString { it.question + "=" + it.answers.joinToString("+") }} $cancelled"
        }

        override fun clearError() = Unit
    }

    private val models =
        listOf(
            RemoteModelOption("anthropic/fable", "Claude Fable", "anthropic", listOf("off", "high"), supportsImage = true),
            RemoteModelOption("zai/glm-5", "GLM 5", "zai", listOf("none", "max"), supportsImage = false),
        )

    private fun state(status: RemoteSessionStatus, items: List<TranscriptItem>): MirrorState =
        MirrorState(
            ready = true,
            paired = true,
            link = LinkSnapshot(LinkStatus.Online, peerOnline = true),
            sessions = listOf(RemoteSessionSummary("s1", "/conv", "对话", "整理周报", null, 1, status, true)),
            models = mapOf("s1" to models),
            transcripts =
                mapOf(
                    "s1" to
                        TranscriptState.Empty.copy(
                            items = items,
                            loaded = true,
                            sessionState = RemoteSessionState(status, modelKey = "anthropic/fable", thinkingLevel = "high"),
                        ),
                ),
        )

    private val finishedTurn =
        listOf(
            TranscriptItem.User("u1", "帮我整理周报", 1_000),
            TranscriptItem.Assistant(
                AssistantTurn("a1", "", "先看看", listOf(ToolCard("t1", "web_search", ToolCardStatus.Done, args = """{"q":"周报"}""")), false, 2_000),
            ),
            TranscriptItem.Assistant(AssistantTurn("a2", "**已完成**", "", emptyList(), false, 3_000)),
            TranscriptItem.Assistant(AssistantTurn("a3", "", "", emptyList(), false, 4_000, error = "rate limited")),
            TranscriptItem.Assistant(AssistantTurn("a4", "", "", emptyList(), false, 5_000, error = "rate limited")),
        )

    @Test
    fun showsTheTurnFoldedWithItsCountedStepsAndRepeatedErrors() {
        val actions = RecordingActions()
        composeRule.setContent {
            AstraviaTheme(ThemeMode.Light) {
                SessionScreen("s1", state(RemoteSessionStatus.Completed, finishedTurn), PromptDraft(), actions, onOpenHome = {})
            }
        }
        composeRule.onNodeWithText("整理周报").assertIsDisplayed()
        composeRule.onNodeWithText("帮我整理周报").assertIsDisplayed()
        composeRule.onNodeWithTag("chat.list").performScrollToNode(hasText("×2"))
        composeRule.onNodeWithText("×2").assertIsDisplayed()
        composeRule.onNodeWithTag("turn.work").assertDoesNotExist()
        composeRule.onNodeWithTag("turn.fold").performClick()
        composeRule.onNodeWithText(str(Res.plurals.chat_steps_done, 2)).performClick()
        composeRule.onNodeWithText("web_search: 周报").assertIsDisplayed()
        composeRule.onNodeWithTag("turn.copy").assertIsDisplayed()
        assertEquals(listOf("open s1"), actions.calls)
    }

    @Test
    fun sendsWhatIsTypedAndStopsARunningTurn() {
        val actions = RecordingActions()
        var current by mutableStateOf(state(RemoteSessionStatus.Completed, finishedTurn))
        // What the composer holds, fed back into the screen as the view model would.
        var typed by mutableStateOf(PromptDraft())
        val typing =
            object : WorkActions by actions {
                override fun setDraft(sessionId: String, draft: PromptDraft) {
                    typed = draft
                }
            }
        composeRule.setContent {
            AstraviaTheme(ThemeMode.Light) {
                SessionScreen("s1", current, typed, typing, onOpenHome = {})
            }
        }
        composeRule.onNodeWithTag("composer.field").performTextInput("再写一份月报")
        assertTrue(buttonIsInside("composer.attach", "composer.box"), "attach sits inside the field")
        assertTrue(buttonIsLeftOf("composer.attach", "composer.field"), "attach sits to the left of the text")
        assertTrue(buttonIsInside("composer.voice", "composer.box"), "voice sits inside the field")
        assertTrue(buttonIsLeftOf("composer.field", "composer.voice"), "voice sits to the right of the text")
        assertTrue(buttonIsLeftOf("composer.box", "composer.send"), "send sits to the right of the field")
        composeRule.onNodeWithTag("composer.send").performClick()
        assertEquals("send s1 再写一份月报", actions.calls.last())

        // The bare test activity pans for the keyboard, which the app itself does not.
        Espresso.closeSoftKeyboard()
        current = state(RemoteSessionStatus.Running, finishedTurn)
        composeRule.waitForIdle()
        assertTrue(buttonIsInside("composer.attach", "composer.box"), "attach stays inside the field")
        assertTrue(buttonIsInside("composer.voice", "composer.box"), "voice stays inside the field")
        assertTrue(buttonIsLeftOf("composer.box", "composer.stop"), "stop sits to the right of the field")
        composeRule.onNodeWithTag("composer.stop").performClick()
        assertEquals("stop s1", actions.calls.last())
        composeRule.onNodeWithTag("turn.status").assertIsDisplayed()
    }

    @Test
    fun readingHistoryIsNotInterruptedAndTheButtonReturnsToTheLatest() {
        val history =
            (1..30).flatMap { n ->
                listOf(
                    TranscriptItem.User("u$n", "问题 $n", n * 1_000L),
                    TranscriptItem.Assistant(AssistantTurn("a$n", "回答 $n\n\n第二段 $n", "", emptyList(), false, n * 1_000L + 500)),
                )
            }
        var current by mutableStateOf(state(RemoteSessionStatus.Running, history))
        composeRule.setContent {
            AstraviaTheme(ThemeMode.Light) {
                SessionScreen("s1", current, PromptDraft(), RecordingActions(), onOpenHome = {})
            }
        }
        composeRule.waitForIdle()
        composeRule.onNodeWithText("问题 30").assertIsDisplayed()

        // The user reads further up; a new reply must not pull them back down.
        composeRule.onNodeWithTag("chat.list").performTouchInput { swipeDown(durationMillis = 300) }
        composeRule.waitForIdle()
        current = state(RemoteSessionStatus.Running, history + TranscriptItem.Assistant(AssistantTurn("a31", "新的回复", "", emptyList(), false, 40_000)))
        composeRule.waitForIdle()
        composeRule.onNodeWithText("新的回复").assertDoesNotExist()

        composeRule.onNodeWithTag("chat.toBottom").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithText("新的回复").assertIsDisplayed()
    }

    @Test
    fun switchesModelAndLevelFromTheTitle() {
        val actions = RecordingActions()
        composeRule.setContent {
            AstraviaTheme(ThemeMode.Light) {
                SessionScreen("s1", state(RemoteSessionStatus.Completed, finishedTurn), PromptDraft(), actions, onOpenHome = {})
            }
        }
        composeRule.onNodeWithTag("chat.modelMenu").performClick()
        composeRule.onNodeWithTag("modelSheet.model.zai/glm-5").performClick()
        assertEquals("configure s1 zai/glm-5 null", actions.calls.last(), "the level the new model lacks is dropped")
        composeRule.onNodeWithTag("modelSheet.level.max").performClick()
        assertEquals("configure s1 zai/glm-5 max", actions.calls.last())
        composeRule.onNodeWithText(str(Res.string.chat_model)).assertIsDisplayed()
    }

    private val question =
        RemoteQuestionRequest(
            "q1",
            listOf(
                RemoteQuestionItem("继续吗？", "确认", listOf(RemoteQuestionOption("继续", ""), RemoteQuestionOption("先停下", "")), false),
                RemoteQuestionItem("通知谁？", "通知", listOf(RemoteQuestionOption("产品", ""), RemoteQuestionOption("测试", "")), true),
            ),
        )

    private fun asking(): MirrorState {
        val base = state(RemoteSessionStatus.WaitingInput, finishedTurn)
        val transcript = base.transcript("s1")
        return base.copy(transcripts = mapOf("s1" to transcript.copy(pendingQuestion = question)))
    }

    @Test
    fun answersEveryQuestionInTurnThenSubmits() {
        val actions = RecordingActions()
        composeRule.setContent {
            AstraviaTheme(ThemeMode.Light) { SessionScreen("s1", asking(), PromptDraft(), actions, onOpenHome = {}) }
        }
        composeRule.onNodeWithTag("composer.field").assertDoesNotExist()
        composeRule.onNodeWithText(str(Res.string.chat_question_title)).assertIsDisplayed()
        composeRule.onNodeWithTag("question.next").assertIsNotEnabled()
        composeRule.onNodeWithTag("question.option.继续").performClick()
        composeRule.onNodeWithTag("question.next").performClick()

        composeRule.onNodeWithText("通知谁？").assertIsDisplayed()
        composeRule.onNodeWithTag("question.option.测试").performClick()
        composeRule.onNodeWithTag("question.other").performClick()
        composeRule.onNodeWithTag("question.otherField").performTextInput("设计")
        composeRule.onNodeWithTag("question.submit").performClick()
        assertEquals("respond s1 q1 继续吗？=继续, 通知谁？=测试+设计 false", actions.calls.last())
    }

    @Test
    fun headerOpensFilesAndNoLongerOffersPinRenameOrRefresh() {
        val actions = RecordingActions()
        composeRule.setContent {
            AstraviaTheme(ThemeMode.Light) {
                SessionScreen("s1", state(RemoteSessionStatus.Completed, finishedTurn), PromptDraft(), actions, onOpenHome = {})
            }
        }
        composeRule.onNodeWithTag("chat.more").assertDoesNotExist()
        composeRule.onNodeWithTag("chat.files").assertDoesNotExist()
        composeRule.onNodeWithText(str(Res.string.session_pin)).assertDoesNotExist()
        composeRule.onNodeWithText(str(Res.string.session_rename)).assertDoesNotExist()
        composeRule.onNodeWithText(str(Res.string.chat_resync)).assertDoesNotExist()

        val reading =
            object : WorkActions by actions {
                override fun files(sessionId: String): FileSource =
                    object : FileSource {
                        override suspend fun list(path: String): List<RemoteFileEntry> = emptyList()

                        override suspend fun stat(href: String): RemoteFileInfo = error("not used")

                        override suspend fun read(info: RemoteFileInfo): FileContent = error("not used")
                    }
            }
        val linked =
            state(RemoteSessionStatus.Completed, finishedTurn).copy(
                link =
                    LinkSnapshot(
                        LinkStatus.Online,
                        peerOnline = true,
                        desktop = RemoteDeviceStatus("desk", null, emptyList(), false, 0),
                    ),
            )
        composeRule.setContent {
            AstraviaTheme(ThemeMode.Light) {
                SessionScreen("s1", linked, PromptDraft(), reading, onOpenHome = {})
            }
        }
        composeRule.onNodeWithText(str(Res.string.files_title)).assertDoesNotExist()
        composeRule.onNodeWithTag("chat.files").assertIsDisplayed().performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("files.panel").assertIsDisplayed()
        composeRule.onNodeWithText(str(Res.string.files_empty)).assertIsDisplayed()
        composeRule.onNodeWithText(str(Res.string.session_pin)).assertDoesNotExist()
        composeRule.onNodeWithText(str(Res.string.session_rename)).assertDoesNotExist()
    }

    @Test
    fun cancelsTheQuestion() {
        val actions = RecordingActions()
        composeRule.setContent {
            AstraviaTheme(ThemeMode.Light) { SessionScreen("s1", asking(), PromptDraft(), actions, onOpenHome = {}) }
        }
        composeRule.onNodeWithTag("question.tab.1").performClick()
        composeRule.onNodeWithText("通知谁？").assertIsDisplayed()
        composeRule.onNodeWithTag("question.cancel").performClick()
        assertEquals("respond s1 q1  true", actions.calls.last())
    }
}
