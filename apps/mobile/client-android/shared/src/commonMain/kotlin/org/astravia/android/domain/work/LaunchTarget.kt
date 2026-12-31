package org.astravia.android.domain.work

/**
 * Where the app opens when started from outside it: a home screen shortcut, the
 * quick settings tile or the widget. Each is named by an intent action, so the system can pin it.
 */
enum class LaunchTarget(val action: String) {
    NewSession("org.astravia.android.action.NEW_SESSION"),
    /** Home's list of sessions. */
    Sessions("org.astravia.android.action.SESSIONS"),
    RemoteControl("org.astravia.android.action.REMOTE_CONTROL"),
    ;

    companion object {
        fun fromAction(action: String?): LaunchTarget? = entries.firstOrNull { it.action == action }
    }
}
