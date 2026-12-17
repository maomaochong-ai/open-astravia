package org.astravia.android.ui.navigation

import org.astravia.android.domain.work.ProjectScope

/** What the root shows: one session at a time, New Session when there is none (the iPhone's `Slot`). */
sealed interface Slot {
    /** `target` is chosen up front: a project, or a workspace's conversations. */
    data class NewSession(val target: ProjectScope.Target = ProjectScope.Conversations()) : Slot

    /** One desktop session; `sessionId` may be the local id of one New Session is starting. */
    data class Session(val sessionId: String) : Slot
}

/** Pages inside the Home drawer, pushed over Home's list. */
sealed interface HomePage {
    data class Project(val cwd: String) : HomePage

    data object Settings : HomePage

    /** Which session news becomes a notification; opened from Settings. */
    data object Notifications : HomePage
}
