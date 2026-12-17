package org.astravia.android.domain.work

import org.astravia.android.domain.remote.MAIN_SPACE_ID
import org.astravia.android.domain.remote.RemoteProjectSummary
import org.astravia.android.domain.remote.RemoteSessionStatus
import org.astravia.android.domain.remote.RemoteSessionSummary
import org.astravia.android.domain.remote.RemoteSpace
import org.astravia.android.domain.remote.RemoteSpaceIcon
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class WorkspacesTest {
    private val work = RemoteSpace("work", "Work", RemoteSpaceIcon("solar", "code"))
    private val play = RemoteSpace("play", "Play", RemoteSpaceIcon("emoji", "🎮"))
    private val workspaces = Workspaces(listOf(work, play))

    private fun session(id: String, cwd: String, space: String = MAIN_SPACE_ID, at: Long = 1) =
        RemoteSessionSummary(id, cwd, if (cwd == "/conv") "对话" else cwd.substringAfterLast('/'), id, null, at, RemoteSessionStatus.Completed, false, spaceId = space)

    private fun state(sessions: List<RemoteSessionSummary>, projects: List<RemoteProjectSummary>, spaces: List<RemoteSpace> = listOf(work, play)) =
        MirrorState(sessions = sessions, projects = projects, spaces = spaces)

    private val projects =
        listOf(
            RemoteProjectSummary("/conv", "对话", "conversation", 0),
            RemoteProjectSummary("/code/app", "app", "project", 2, "work"),
            RemoteProjectSummary("/code/game", "game", "project", 1, "play"),
            RemoteProjectSummary("/code/misc", "misc", "project", 1),
        )

    @Test
    fun listsMainFirstThenTheDesktopsWorkspacesInItsOrder() {
        assertEquals(listOf(MAIN_SPACE_ID, "work", "play"), workspaces.ids)
        assertTrue(workspaces.hasCustom)
        assertFalse(Workspaces.None.hasCustom, "no custom workspace, nothing about workspaces shows")
        assertEquals(listOf(MAIN_SPACE_ID), Workspaces.None.ids)
    }

    @Test
    fun aWorkspaceTheDesktopNoLongerHasFallsBackToMain() {
        assertEquals("work", workspaces.resolve("work"))
        assertEquals(MAIN_SPACE_ID, workspaces.resolve("gone"))
        assertEquals(ProjectScope.Conversations(MAIN_SPACE_ID), workspaces.normalize(ProjectScope.Conversations("gone")))
        assertEquals(ProjectScope.Space(MAIN_SPACE_ID), workspaces.normalize(ProjectScope.Space("gone")))
        assertEquals(ProjectScope.Project("/code/app"), workspaces.normalize(ProjectScope.Project("/code/app")))
        assertEquals(ProjectScope.All, workspaces.normalize(ProjectScope.All))
        assertEquals(ProjectScope.Conversations("work"), workspaces.normalize(ProjectScope.Conversations("work")))
    }

    @Test
    fun withoutCustomWorkspacesAWorkspaceWideChoiceIsEverySession() {
        assertEquals(ProjectScope.All, Workspaces.None.normalize(ProjectScope.Space("work")))
        assertEquals(ProjectScope.Conversations(), Workspaces.None.normalize(ProjectScope.Conversations("work")))
    }

    @Test
    fun aNewSessionStartsInTheChosenWorkspacesConversationsOrTheProject() {
        assertEquals(ProjectScope.Conversations("work"), workspaces.startTarget(ProjectScope.Space("work")))
        assertEquals(ProjectScope.Conversations(), workspaces.startTarget(ProjectScope.Space("gone")))
        assertEquals(ProjectScope.Conversations(), workspaces.startTarget(ProjectScope.All))
        assertEquals(ProjectScope.Project("/code/app"), workspaces.startTarget(ProjectScope.Project("/code/app")))
    }

    @Test
    fun theSheetOpensOnTheWorkspaceOfTheCurrentChoice() {
        val digests = ProjectDigest.all(emptyList(), projects, "/conv")
        assertEquals("work", workspaces.shown(ProjectScope.Project("/code/app"), digests))
        assertEquals("play", workspaces.shown(ProjectScope.Conversations("play"), digests))
        assertEquals("work", workspaces.shown(ProjectScope.Space("work"), digests))
        assertEquals(MAIN_SPACE_ID, workspaces.shown(ProjectScope.All, digests))
        assertEquals(MAIN_SPACE_ID, workspaces.shown(ProjectScope.Project("/unknown"), digests))
        assertEquals(MAIN_SPACE_ID, workspaces.shown(ProjectScope.Conversations("gone"), digests))
    }

    @Test
    fun aProjectCarriesItsWorkspaceFromTheProjectListOrItsSessions() {
        val digests = ProjectDigest.all(listOf(session("a", "/code/app", "work"), session("m", "/code/new", "play")), projects, "/conv")
        assertEquals(mapOf("/code/app" to "work", "/code/new" to "play", "/code/game" to "play", "/code/misc" to MAIN_SPACE_ID), digests.associate { it.cwd to it.spaceId })
    }

    @Test
    fun theSheetListsOnlyTheViewedWorkspacesProjectsAndConversations() {
        val sessions =
            listOf(
                session("c1", "/conv"),
                session("c2", "/conv", "work"),
                session("c3", "/conv", "work"),
                session("a1", "/code/app", "work", at = 5),
                session("g1", "/code/game", "play"),
            )
        val s = state(sessions, projects)
        val work = ProjectPicker.rows(s, "work", "")
        assertEquals(listOf("/code/app"), work.projects.map { it.cwd })
        assertEquals(2, work.conversations)
        assertEquals(3, work.workspaceSessions)
        assertEquals(5, work.allSessions)
        val main = ProjectPicker.rows(s, MAIN_SPACE_ID, "")
        assertEquals(listOf("/code/misc"), main.projects.map { it.cwd })
        assertEquals(1, main.conversations)
    }

    @Test
    fun searchSpansEveryWorkspace() {
        val s = state(emptyList(), projects)
        assertEquals(listOf("game", "misc"), ProjectPicker.rows(s, "work", "m").projects.map { it.name }.sorted(), "hits come from workspaces other than the one shown")
    }

    @Test
    fun withoutWorkspacesTheSheetListsWhatItDidBefore() {
        val s = state(listOf(session("c1", "/conv"), session("a1", "/code/app")), projects.map { it.copy(spaceId = MAIN_SPACE_ID) }, spaces = emptyList())
        assertFalse(s.workspaces.hasCustom)
        val rows = ProjectPicker.rows(s, MAIN_SPACE_ID, "")
        assertEquals(listOf("/code/app", "/code/game", "/code/misc"), rows.projects.map { it.cwd }.sorted())
        assertEquals(1, rows.conversations)
    }

    @Test
    fun aChatStartsItsNextSessionInItsOwnProjectOrWorkspace() {
        val s = state(emptyList(), projects)
        assertEquals(ProjectScope.Conversations(), s.newSessionTarget(null))
        assertEquals(ProjectScope.Project("/code/app"), s.newSessionTarget(session("a", "/code/app", "work")))
        assertEquals(ProjectScope.Conversations("play"), s.newSessionTarget(session("c", "/conv", "play")))
        assertEquals(ProjectScope.Conversations(), s.newSessionTarget(session("c", "/conv", "gone")), "a workspace that is gone starts in main")
    }
}
