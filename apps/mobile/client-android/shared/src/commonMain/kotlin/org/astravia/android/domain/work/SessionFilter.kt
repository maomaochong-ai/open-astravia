package org.astravia.android.domain.work

import org.astravia.android.domain.remote.MAIN_SPACE_ID
import org.astravia.android.domain.remote.RemoteSessionStatus
import org.astravia.android.domain.remote.RemoteSessionSummary

/**
 * The status groups the work list filters by. Sessions waiting on the user's
 * answer are their own group, apart from those still running on their own.
 */
enum class SessionStatusGroup {
    Waiting,
    Processing,
    Done,
    ;

    companion object {
        fun of(status: RemoteSessionStatus): SessionStatusGroup =
            when (status) {
                RemoteSessionStatus.WaitingInput -> Waiting
                RemoteSessionStatus.Running, RemoteSessionStatus.Thinking -> Processing
                RemoteSessionStatus.Idle,
                RemoteSessionStatus.Completed,
                RemoteSessionStatus.Error,
                RemoteSessionStatus.Aborted,
                -> Done
            }
    }
}

/**
 * What the project picker chooses. Every case that names a workspace carries its id, so a
 * choice never leaves the workspace to a side field. [Target]s are where a new session can start.
 */
sealed interface ProjectScope {
    /** Every session everywhere; Home only. */
    data object All : ProjectScope

    /** Every session of one workspace, conversations and projects alike; Home only. */
    data class Space(val id: String) : ProjectScope

    /** Where a new session can start. */
    sealed interface Target : ProjectScope

    /** The conversations of one workspace; with no custom workspace, the desktop's conversations. */
    data class Conversations(val spaceId: String = MAIN_SPACE_ID) : Target

    /** One project, which belongs to exactly one workspace. */
    data class Project(val cwd: String) : Target

    /** Where a session started under this choice goes: everywhere else starts in a conversation. */
    val startTarget: Target
        get() =
            when (this) {
                All -> Conversations()
                is Space -> Conversations(id)
                is Target -> this
            }
}

/** `target` as a string, for state that survives the screen being recreated. */
fun ProjectScope.Target.encode(): String =
    when (this) {
        is ProjectScope.Conversations -> "c:$spaceId"
        is ProjectScope.Project -> "p:$cwd"
    }

/** The inverse of [encode]; null for anything it did not write. */
fun decodeTarget(saved: String): ProjectScope.Target? =
    when {
        saved.startsWith("c:") -> ProjectScope.Conversations(saved.substring(2))
        saved.startsWith("p:") -> ProjectScope.Project(saved.substring(2))
        else -> null
    }

/** A project that has sessions, for the project filter. */
data class ProjectFilterOption(val cwd: String, val name: String, val count: Int)

/** What the work list shows: a status group and a [ProjectScope]. */
data class SessionFilter(
    val status: SessionStatusGroup? = null,
    val scope: ProjectScope = ProjectScope.All,
) {
    /** The project the list is narrowed to, if any. */
    val projectCwd: String? get() = (scope as? ProjectScope.Project)?.cwd

    fun withStatus(status: SessionStatusGroup?): SessionFilter = copy(status = status)

    fun withScope(scope: ProjectScope): SessionFilter = copy(scope = scope)

    /** Anything narrowed down; the default state shows every session. */
    val isActive: Boolean
        get() = this != SessionFilter()

    /**
     * `conversationCwd` tells conversations from projects; while it is unknown
     * no session is a conversation, and a project choice still matches by path.
     */
    fun matches(session: RemoteSessionSummary, conversationCwd: String?): Boolean {
        if (status != null && SessionStatusGroup.of(session.status) != status) return false
        return when (scope) {
            ProjectScope.All -> true
            is ProjectScope.Space -> session.spaceId == scope.id
            is ProjectScope.Conversations -> session.projectCwd == conversationCwd && session.spaceId == scope.spaceId
            is ProjectScope.Project -> session.projectCwd != conversationCwd && session.projectCwd == scope.cwd
        }
    }

    /**
     * Filtered and ordered for display: pinned sessions first (newest pin on top),
     * then those waiting on the user, then newest first.
     */
    fun apply(sessions: List<RemoteSessionSummary>, conversationCwd: String?): List<RemoteSessionSummary> =
        ordered(sessions.filter { matches(it, conversationCwd) })

    companion object {
        fun ordered(sessions: List<RemoteSessionSummary>): List<RemoteSessionSummary> =
            sessions.sortedWith(
                compareByDescending<RemoteSessionSummary> { it.pinnedAt ?: Long.MIN_VALUE }
                    .thenByDescending { it.status == RemoteSessionStatus.WaitingInput }
                    .thenByDescending { it.updatedAt },
            )

        /** The projects that have sessions, for the project filter, with their counts. */
        fun projects(sessions: List<RemoteSessionSummary>, conversationCwd: String?): List<ProjectFilterOption> {
            val byCwd = linkedMapOf<String, ProjectFilterOption>()
            for (session in sessions) {
                if (session.projectCwd == conversationCwd) continue
                val known = byCwd[session.projectCwd]
                byCwd[session.projectCwd] = known?.copy(count = known.count + 1) ?: ProjectFilterOption(session.projectCwd, session.projectName, 1)
            }
            return byCwd.values.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })
        }
    }
}
