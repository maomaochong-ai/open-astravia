package org.astravia.android.domain.work

import org.astravia.android.domain.remote.MAIN_SPACE_ID
import org.astravia.android.domain.remote.RemoteSessionStatus
import org.astravia.android.domain.remote.RemoteSessionSummary
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SessionFilterTest {
    private fun session(id: String, status: RemoteSessionStatus, at: Long, cwd: String = "/conv", name: String = "对话", pinnedAt: Long? = null) =
        RemoteSessionSummary(id, cwd, name, id, null, at, status, false, pinnedAt)

    private val sessions =
        listOf(
            session("chat-done", RemoteSessionStatus.Completed, 50),
            session("chat-ask", RemoteSessionStatus.WaitingInput, 10),
            session("app-run", RemoteSessionStatus.Running, 40, "/code/app", "app"),
            session("app-think", RemoteSessionStatus.Thinking, 45, "/code/app", "app"),
            session("app-fail", RemoteSessionStatus.Error, 30, "/code/app", "app"),
            session("web-ask", RemoteSessionStatus.WaitingInput, 20, "/code/web", "web"),
            session("web-stop", RemoteSessionStatus.Aborted, 60, "/code/web", "web"),
            session("web-idle", RemoteSessionStatus.Idle, 5, "/code/web", "web"),
        )

    private fun ids(filter: SessionFilter, list: List<RemoteSessionSummary> = sessions): List<String> =
        filter.apply(list, conversationCwd = "/conv").map { it.id }

    @Test
    fun groupsStatusesSoWaitingIsNotAlsoProcessing() {
        assertEquals(SessionStatusGroup.Waiting, SessionStatusGroup.of(RemoteSessionStatus.WaitingInput))
        assertEquals(
            listOf(SessionStatusGroup.Processing, SessionStatusGroup.Processing),
            listOf(RemoteSessionStatus.Running, RemoteSessionStatus.Thinking).map(SessionStatusGroup::of),
        )
        assertEquals(
            List(4) { SessionStatusGroup.Done },
            listOf(RemoteSessionStatus.Idle, RemoteSessionStatus.Completed, RemoteSessionStatus.Error, RemoteSessionStatus.Aborted).map(SessionStatusGroup::of),
        )
    }

    @Test
    fun pinsWaitingSessionsAboveEverythingElseThenNewestFirst() {
        assertEquals(listOf("web-ask", "chat-ask", "web-stop", "chat-done", "app-think", "app-run", "app-fail", "web-idle"), ids(SessionFilter()))
    }

    @Test
    fun putsPinnedSessionsOnTopNewestPinFirstWithinTheFilter() {
        val list =
            sessions.map {
                when (it.id) {
                    "chat-done" -> it.copy(pinnedAt = 100)
                    "web-stop" -> it.copy(pinnedAt = 200)
                    else -> it
                }
            }
        assertEquals(listOf("web-stop", "chat-done", "web-ask", "chat-ask"), ids(SessionFilter(), list).take(4))
        assertEquals(
            listOf("web-stop", "web-ask", "web-idle"),
            ids(SessionFilter(scope = ProjectScope.Project("/code/web")), list),
            "a pin only lifts the session where the filter shows it",
        )
    }

    @Test
    fun narrowsByStatusKindAndProject() {
        assertEquals(listOf("app-think", "app-run"), ids(SessionFilter(status = SessionStatusGroup.Processing)))
        assertEquals(listOf("chat-done"), ids(SessionFilter(status = SessionStatusGroup.Done, scope = ProjectScope.Conversations())))
        assertEquals(
            listOf("web-ask"),
            ids(SessionFilter(status = SessionStatusGroup.Waiting, scope = ProjectScope.Project("/code/web"))),
        )
    }

    @Test
    fun isActiveOnlyWhenSomethingIsNarrowed() {
        assertFalse(SessionFilter().isActive)
        assertTrue(SessionFilter(status = SessionStatusGroup.Waiting).isActive)
        assertTrue(SessionFilter(scope = ProjectScope.Conversations()).isActive)
        assertTrue(SessionFilter(scope = ProjectScope.Space("work")).isActive)
        assertFalse(SessionFilter(SessionStatusGroup.Waiting).withStatus(null).isActive)
    }

    @Test
    fun listsTheProjectsThatHaveSessionsWithTheirCounts() {
        val projects = SessionFilter.projects(sessions, conversationCwd = "/conv")
        assertEquals(listOf("app", "web"), projects.map { it.name })
        assertEquals(listOf(3, 3), projects.map { it.count })
    }

    @Test
    fun noSessionIsAConversationUntilTheConversationBucketIsKnown() {
        assertTrue(SessionFilter(scope = ProjectScope.Conversations()).apply(sessions, conversationCwd = null).isEmpty())
        assertEquals(3, SessionFilter(scope = ProjectScope.Project("/code/app")).apply(sessions, conversationCwd = null).size)
    }

    @Test
    fun scopeChangesKeepTheStatusAndReplaceTheWholeChoice() {
        var filter = SessionFilter(status = SessionStatusGroup.Waiting)
        assertEquals(ProjectScope.All, filter.scope)
        filter = filter.withScope(ProjectScope.Project("/a"))
        assertEquals("/a", filter.projectCwd)
        filter = filter.withScope(ProjectScope.Conversations("work"))
        assertEquals(SessionFilter(SessionStatusGroup.Waiting, ProjectScope.Conversations("work")), filter)
        assertNull(filter.projectCwd, "leaving a project drops its path")
        assertEquals(SessionFilter(SessionStatusGroup.Waiting), filter.withScope(ProjectScope.All))
    }

    private fun inSpace(vararg spaces: Pair<String, String>) = sessions.map { it.copy(spaceId = spaces.toMap()[it.id] ?: MAIN_SPACE_ID) }

    @Test
    fun matchesByWorkspaceWhereTheScopeNamesOne() {
        val list = inSpace("chat-done" to "work", "app-run" to "work", "app-think" to "work", "app-fail" to "work", "web-ask" to "play")
        assertEquals(listOf("chat-done", "app-think", "app-run", "app-fail"), ids(SessionFilter(scope = ProjectScope.Space("work")), list))
        assertEquals(listOf("chat-done"), ids(SessionFilter(scope = ProjectScope.Conversations("work")), list), "only conversations of that workspace")
        assertEquals(listOf("chat-ask"), ids(SessionFilter(scope = ProjectScope.Conversations()), list), "the main workspace keeps what stayed in it")
        assertEquals(listOf("app-think", "app-run", "app-fail"), ids(SessionFilter(scope = ProjectScope.Project("/code/app")), list))
        assertEquals(sessions.size, ids(SessionFilter(), list).size)
    }

    @Test
    fun withoutWorkspacesConversationsOfMainIsTodaysConversations() {
        assertEquals(listOf("chat-ask", "chat-done"), ids(SessionFilter(scope = ProjectScope.Conversations())))
    }

    @Test
    fun aStartedSessionGoesToTheConversationsOfTheChosenWorkspaceOrTheProject() {
        assertEquals(ProjectScope.Conversations(), ProjectScope.All.startTarget)
        assertEquals(ProjectScope.Conversations("work"), ProjectScope.Space("work").startTarget)
        assertEquals(ProjectScope.Conversations("work"), ProjectScope.Conversations("work").startTarget)
        assertEquals(ProjectScope.Project("/a"), ProjectScope.Project("/a").startTarget)
    }

    @Test
    fun aTargetSurvivesBeingSavedAsAString() {
        listOf(ProjectScope.Conversations(), ProjectScope.Conversations("work"), ProjectScope.Project("/code/a:b")).forEach {
            assertEquals(it, decodeTarget(it.encode()))
        }
        assertNull(decodeTarget("/code/app"))
    }
}
