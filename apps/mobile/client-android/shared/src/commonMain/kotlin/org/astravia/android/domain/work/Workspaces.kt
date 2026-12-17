package org.astravia.android.domain.work

import org.astravia.android.domain.remote.MAIN_SPACE_ID
import org.astravia.android.domain.remote.RemoteSpace

/**
 * The desktop's workspaces as the phone lists them: the main workspace, which the desktop
 * never lists, then its custom ones in the desktop's order. A desktop with no custom
 * workspace is the old single bucket, and nothing about workspaces shows.
 */
class Workspaces(val custom: List<RemoteSpace> = emptyList()) {
    /** Whether the desktop has any workspace besides the main one; the switcher only shows then. */
    val hasCustom: Boolean get() = custom.isNotEmpty()

    /** The ids to list, the main workspace first. */
    val ids: List<String> get() = listOf(MAIN_SPACE_ID) + custom.map { it.id }

    fun space(id: String): RemoteSpace? = custom.firstOrNull { it.id == id }

    /** `id` when the desktop still has that workspace, otherwise the main one. */
    fun resolve(id: String): String = if (id == MAIN_SPACE_ID || custom.any { it.id == id }) id else MAIN_SPACE_ID

    /**
     * A choice made earlier, brought back to what exists now: a workspace the desktop no longer
     * has falls back to the main one. Without custom workspaces "everything in a workspace"
     * is every session, so it becomes [ProjectScope.All].
     */
    fun normalize(scope: ProjectScope): ProjectScope =
        when (scope) {
            ProjectScope.All, is ProjectScope.Project -> scope
            is ProjectScope.Space -> if (hasCustom) ProjectScope.Space(resolve(scope.id)) else ProjectScope.All
            is ProjectScope.Conversations -> ProjectScope.Conversations(resolve(scope.spaceId))
        }

    /** Where a new session starts under `scope`, with a stale workspace already replaced. */
    fun startTarget(scope: ProjectScope): ProjectScope.Target = normalize(scope).startTarget

    /**
     * The workspace the picker shows for `scope`: the one it names, a project's own, else
     * the main one. `projects` tells which workspace a project is in.
     */
    fun shown(scope: ProjectScope, projects: List<ProjectDigest>): String =
        resolve(
            when (scope) {
                ProjectScope.All -> MAIN_SPACE_ID
                is ProjectScope.Space -> scope.id
                is ProjectScope.Conversations -> scope.spaceId
                is ProjectScope.Project -> projects.firstOrNull { it.cwd == scope.cwd }?.spaceId ?: MAIN_SPACE_ID
            },
        )

    companion object {
        val None = Workspaces()
    }
}

/** What the project picker lists for one workspace: counts for its scope rows and its projects. */
data class ProjectPickerRows(
    val allSessions: Int,
    val workspaceSessions: Int,
    val conversations: Int,
    val projects: List<ProjectDigest>,
)

object ProjectPicker {
    /**
     * `spaceId` is the workspace being looked at. A blank `query` lists that workspace's
     * projects; otherwise the search runs over every workspace.
     */
    fun rows(state: MirrorState, spaceId: String, query: String): ProjectPickerRows {
        val digests = ProjectDigest.all(state.sessions, state.projects, state.conversationCwd)
        val searching = query.isNotBlank()
        return ProjectPickerRows(
            allSessions = state.sessions.size,
            workspaceSessions = state.sessions.count { it.spaceId == spaceId },
            conversations = state.sessions.count { it.projectCwd == state.conversationCwd && it.spaceId == spaceId },
            projects = if (searching) digests.filter { HomeSearch.matches(it, query) } else digests.filter { it.spaceId == spaceId },
        )
    }
}
