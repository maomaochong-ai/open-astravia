package org.astravia.android.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import java.time.LocalTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import org.jetbrains.compose.resources.getPluralString
import org.jetbrains.compose.resources.getString
import org.astravia.android.core.nowEpochMs
import org.astravia.android.domain.remote.RemoteQuestionRequest
import org.astravia.android.domain.remote.RemoteSessionSummary
import org.astravia.android.domain.remote.connection.PlatformRemoteLogger
import org.astravia.android.domain.work.Delivery
import org.astravia.android.domain.work.HeldAlert
import org.astravia.android.domain.work.NotificationRules
import org.astravia.android.domain.work.QuickReply
import org.astravia.android.domain.work.SessionAlert
import org.astravia.android.domain.work.SessionAlerts
import org.astravia.android.resources.Res
import org.astravia.android.resources.notify_channel_link
import org.astravia.android.resources.notify_channel_quiet
import org.astravia.android.resources.notify_channel_sessions
import org.astravia.android.resources.notify_failed
import org.astravia.android.resources.notify_finished
import org.astravia.android.resources.notify_link_text
import org.astravia.android.resources.notify_link_title
import org.astravia.android.resources.notify_needs_you
import org.astravia.android.resources.notify_reply
import org.astravia.android.resources.notify_reply_failed
import org.astravia.android.resources.notify_reply_hint
import org.astravia.android.resources.notify_summary
import org.astravia.android.resources.work_untitled
import org.astravia.android.shared.R

/**
 * Tells the user about sessions while the app is out of sight: a session that starts
 * waiting on them, and one whose turn finishes or fails. Tapping one opens its chat.
 * Nothing is posted while the app is on screen, where the list already shows it, except
 * what arrived in the moments before it left.
 */
object SessionNotifier {
    /** The intent extra naming the session a notification opens. */
    const val EXTRA_SESSION_ID = "org.astravia.android.extra.SESSION_ID"
    /** The paired computer owning that session, so tapping opens the right desktop. */
    const val EXTRA_DESKTOP_KEY = "org.astravia.android.extra.DESKTOP_KEY"

    private const val CHANNEL_SESSIONS = "sessions"
    private const val CHANNEL_LINK = "link"
    const val LINK_NOTIFICATION_ID = 1
    private const val SUMMARY_NOTIFICATION_ID = 2
    private const val GROUP_SESSIONS = "org.astravia.android.sessions"

    /** Session news during quiet hours: shown, without sound or vibration. */
    private const val CHANNEL_SESSIONS_QUIET = "sessions_quiet"

    /** The key a typed reply arrives under. */
    const val KEY_REPLY = "org.astravia.android.reply"
    private const val TYPED = QuickReply.MAX_CHOICES

    fun watch(context: Context, container: AppContainer, scope: CoroutineScope) {
        // News that came while the app still counted as on screen, in case it was already leaving.
        val held = mutableMapOf<String, List<HeldAlert>>()
        suspend fun announce(desktopKey: String, alert: SessionAlert) {
            val state = container.desktopStates.value[desktopKey] ?: return
            val desktopName = container.desktops.value.firstOrNull { it.id == desktopKey }?.name
            val now = LocalTime.now()
            val delivery =
                NotificationRules.delivery(alert, state.session(alert.sessionId)?.projectCwd, container.preferences.notifications.value, now.hour * 60 + now.minute)
            if (delivery == Delivery.Skip) return
            val question = (alert as? SessionAlert.NeedsYou)?.let { state.transcript(it.sessionId).pendingQuestion }
            post(context, alert, question, desktopKey, desktopName, silent = delivery == Delivery.Silent)
        }
        scope.launch {
            var last = emptyMap<String, List<RemoteSessionSummary>>()
            var known = emptySet<String>()
            container.desktopStates.collect { states ->
                for ((key, state) in states) {
                    val previous = last[key]
                    val isNew = key !in known
                    last = last + (key to state.sessions)
                    known = known + key
                    if (isNew) continue
                    val alerts = SessionAlerts.between(previous.orEmpty(), state.sessions)
                    if (alerts.isEmpty()) continue
                    if (container.visible.value) {
                        // Keep only what the grace window can still post; the app may stay in front for hours.
                        val now = nowEpochMs()
                        held[key] = SessionAlerts.recent(held[key].orEmpty() + alerts.map { HeldAlert(it, now) }, now)
                    } else {
                        alerts.forEach { announce(key, it) }
                    }
                }
                val removed = known - states.keys
                if (removed.isNotEmpty()) {
                    known = known - removed
                    last = last.filterKeys { it !in removed }
                    removed.forEach { held.remove(it) }
                }
            }
        }
        scope.launch {
            container.visible.drop(1).collect { shown ->
                if (!shown) {
                    val now = nowEpochMs()
                    val states = container.desktopStates.value
                    held.forEach { (key, alerts) ->
                        val state = states[key] ?: return@forEach
                        SessionAlerts.dueOnLeaving(alerts, state.sessions, now).forEach { announce(key, it) }
                    }
                }
                held.clear()
            }
        }
    }

    private suspend fun post(
        context: Context,
        alert: SessionAlert,
        question: RemoteQuestionRequest?,
        desktopKey: String,
        desktopName: String?,
        silent: Boolean = false,
    ) {
        if (!allowed(context)) return
        ensureChannels(context)
        val text =
            getString(
                when (alert) {
                    is SessionAlert.NeedsYou -> Res.string.notify_needs_you
                    is SessionAlert.Finished -> Res.string.notify_finished
                    is SessionAlert.Failed -> Res.string.notify_failed
                },
            )
        val prompt = question?.let(QuickReply::prompt)
        val builder =
            NotificationCompat.Builder(context, if (silent) CHANNEL_SESSIONS_QUIET else CHANNEL_SESSIONS)
                .setSmallIcon(R.drawable.ic_stat_astravia)
                .setContentTitle(alert.title.ifEmpty { getString(Res.string.work_untitled) })
                .setContentText(prompt ?: text)
                .setSilent(silent)
                .setGroup(GROUP_SESSIONS)
                .setAutoCancel(true)
                .setCategory(if (alert is SessionAlert.NeedsYou) NotificationCompat.CATEGORY_REMINDER else NotificationCompat.CATEGORY_STATUS)
                .setPriority(if (alert is SessionAlert.NeedsYou) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
                .setContentIntent(openSession(context, alert.sessionId, desktopKey))
        if (!desktopName.isNullOrBlank()) builder.setSubText(desktopName)
        if (prompt != null) builder.setStyle(NotificationCompat.BigTextStyle().bigText(prompt))
        if (question != null && QuickReply.canReply(question)) {
            // Buttons for the options that fit, then a typed reply, answered without opening the app.
            val choices = QuickReply.choices(question)
            choices.forEachIndexed { index, label ->
                builder.addAction(0, label, reply(context, desktopKey, alert.sessionId, question.requestId, index, label))
            }
            if (choices.size < QuickReply.MAX_CHOICES) {
                val input = RemoteInput.Builder(KEY_REPLY).setLabel(getString(Res.string.notify_reply_hint)).build()
                builder.addAction(
                    NotificationCompat.Action.Builder(0, getString(Res.string.notify_reply), reply(context, desktopKey, alert.sessionId, question.requestId, TYPED, null))
                        .addRemoteInput(input)
                        .setAllowGeneratedReplies(false)
                        .build(),
                )
            }
        }
        // One notification per session: a newer state replaces the older one.
        runCatching { NotificationManagerCompat.from(context).notify(notificationId(desktopKey, alert.sessionId), builder.build()) }
            .onFailure { PlatformRemoteLogger.warn("session notification failed", mapOf("error" to (it.message ?: it::class.simpleName))) }
        updateSummary(context)
    }

    /**
     * Several sessions with news fold into one group under a line saying how many, instead
     * of a column of separate notifications. The summary itself never sounds: the news in it
     * already did, or arrived quietly on purpose.
     */
    private suspend fun updateSummary(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val grouped =
            manager.activeNotifications.filter { it.notification.group == GROUP_SESSIONS && it.id != SUMMARY_NOTIFICATION_ID }
        if (grouped.size < 2) {
            NotificationManagerCompat.from(context).cancel(SUMMARY_NOTIFICATION_ID)
            return
        }
        val titles = grouped.mapNotNull { it.notification.extras.getCharSequence(Notification.EXTRA_TITLE) }
        val headline = getPluralString(Res.plurals.notify_summary, grouped.size, grouped.size)
        val summary =
            NotificationCompat.Builder(context, CHANNEL_SESSIONS_QUIET)
                .setSmallIcon(R.drawable.ic_stat_astravia)
                .setContentTitle(headline)
                .setContentText(titles.joinToString(", "))
                .setStyle(NotificationCompat.InboxStyle().also { style -> titles.take(6).forEach(style::addLine) }.setSummaryText(headline))
                .setGroup(GROUP_SESSIONS)
                .setGroupSummary(true)
                .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
                .setSilent(true)
                .setAutoCancel(true)
                .setContentIntent(openSession(context, null))
                .build()
        runCatching { NotificationManagerCompat.from(context).notify(SUMMARY_NOTIFICATION_ID, summary) }
    }

    /** After an answer from the notification: gone when it arrived, a way back into the app when not. */
    suspend fun replied(context: Context, desktopKey: String?, sessionId: String, title: String, delivered: Boolean) {
        val manager = NotificationManagerCompat.from(context)
        val id = notificationId(desktopKey, sessionId)
        if (delivered) {
            manager.cancel(id)
            updateSummary(context)
            return
        }
        if (!allowed(context)) return
        ensureChannels(context)
        val notification =
            NotificationCompat.Builder(context, CHANNEL_SESSIONS)
                .setSmallIcon(R.drawable.ic_stat_astravia)
                .setContentTitle(title.ifEmpty { getString(Res.string.work_untitled) })
                .setContentText(getString(Res.string.notify_reply_failed))
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(openSession(context, sessionId, desktopKey))
                .build()
        runCatching { manager.notify(id, notification) }
    }

    private fun reply(context: Context, desktopKey: String?, sessionId: String, requestId: String, slot: Int, answer: String?): PendingIntent {
        val intent =
            Intent(context, QuestionReplyReceiver::class.java)
                .putExtra(EXTRA_SESSION_ID, sessionId)
                .putExtra(QuestionReplyReceiver.EXTRA_REQUEST_ID, requestId)
                .apply {
                    if (desktopKey != null) putExtra(EXTRA_DESKTOP_KEY, desktopKey)
                    if (answer != null) putExtra(QuestionReplyReceiver.EXTRA_ANSWER, answer)
                }
        // A typed reply needs a mutable intent for the system to add the text to.
        val mutability = if (answer == null) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getBroadcast(context, notificationId(desktopKey, sessionId) * 31 + slot, intent, PendingIntent.FLAG_UPDATE_CURRENT or mutability)
    }

    /** The ongoing notice while the link is kept up in the background. */
    suspend fun linkNotification(context: Context, desktopName: String): Notification {
        ensureChannels(context)
        return NotificationCompat.Builder(context, CHANNEL_LINK)
            .setSmallIcon(R.drawable.ic_stat_astravia)
            .setContentTitle(getString(Res.string.notify_link_title, desktopName))
            .setContentText(getString(Res.string.notify_link_text))
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setContentIntent(openSession(context, null))
            .build()
    }

    /**
     * The ongoing notice before its localized text is loaded: the app's name only. Its
     * channel is made here too, under the app's name until [linkNotification] names it.
     */
    fun plainLinkNotification(context: Context): Notification {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = context.getSystemService(NotificationManager::class.java)
            if (manager != null && manager.getNotificationChannel(CHANNEL_LINK) == null) {
                val label = context.applicationInfo.loadLabel(context.packageManager)
                manager.createNotificationChannel(NotificationChannel(CHANNEL_LINK, label, NotificationManager.IMPORTANCE_MIN).apply { setShowBadge(false) })
            }
        }
        return NotificationCompat.Builder(context, CHANNEL_LINK)
            .setSmallIcon(R.drawable.ic_stat_astravia)
            .setContentTitle(context.applicationInfo.loadLabel(context.packageManager))
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setContentIntent(openSession(context, null))
            .build()
    }

    fun allowed(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun notificationId(desktopKey: String?, sessionId: String): Int =
        (desktopKey.orEmpty() + ":" + sessionId).hashCode()

    private fun openSession(context: Context, sessionId: String?, desktopKey: String? = null): PendingIntent {
        val intent =
            (context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent())
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .apply {
                    if (sessionId != null) {
                        putExtra(EXTRA_SESSION_ID, sessionId)
                        if (desktopKey != null) putExtra(EXTRA_DESKTOP_KEY, desktopKey)
                    }
                }
        val requestCode = if (sessionId == null) 0 else notificationId(desktopKey, sessionId)
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private suspend fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_SESSIONS, getString(Res.string.notify_channel_sessions), NotificationManager.IMPORTANCE_HIGH),
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_LINK, getString(Res.string.notify_channel_link), NotificationManager.IMPORTANCE_MIN).apply { setShowBadge(false) },
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_SESSIONS_QUIET, getString(Res.string.notify_channel_quiet), NotificationManager.IMPORTANCE_LOW),
        )
    }
}
