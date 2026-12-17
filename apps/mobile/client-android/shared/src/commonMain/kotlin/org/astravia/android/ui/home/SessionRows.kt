package org.astravia.android.ui.home

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import org.astravia.android.ui.theme.astraviaExtra
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Sort
import androidx.compose.material.icons.automirrored.outlined.CallSplit
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material.icons.filled.QuestionMark
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.jetbrains.compose.resources.pluralStringResource
import org.jetbrains.compose.resources.stringResource
import org.astravia.android.domain.remote.RemoteSessionStatus
import org.astravia.android.domain.remote.RemoteSessionSummary
import org.astravia.android.domain.remote.RemoteSessionWorktree
import org.astravia.android.domain.work.ProjectDigest
import org.astravia.android.domain.work.ProjectScope
import org.astravia.android.domain.work.SessionFilter
import org.astravia.android.domain.work.SessionStatusGroup
import org.astravia.android.resources.Res
import org.astravia.android.resources.chat_more
import org.astravia.android.resources.home_filter_status
import org.astravia.android.resources.home_pick_project
import org.astravia.android.resources.home_session_count
import org.astravia.android.resources.home_tasks
import org.astravia.android.resources.home_updated
import org.astravia.android.resources.new_session_title
import org.astravia.android.resources.session_delete
import org.astravia.android.resources.session_delete_message
import org.astravia.android.resources.session_delete_title
import org.astravia.android.resources.session_name
import org.astravia.android.resources.session_pin
import org.astravia.android.resources.session_pinned
import org.astravia.android.resources.session_rename
import org.astravia.android.resources.session_rename_title
import org.astravia.android.resources.session_unpin
import org.astravia.android.resources.session_worktree_removed
import org.astravia.android.resources.work_group_done
import org.astravia.android.resources.work_group_processing
import org.astravia.android.resources.work_group_waiting
import org.astravia.android.resources.work_status_all
import org.astravia.android.ui.components.AstraviaConfirmDialog
import org.astravia.android.ui.components.AstraviaTextInputDialog
import org.astravia.android.ui.design.GlassCapsuleButton
import org.astravia.android.ui.design.StatusGlyph
import org.astravia.android.ui.design.AstraviaMotion
import org.astravia.android.ui.design.springClickable
import org.astravia.android.ui.design.statusLabel
import org.astravia.android.ui.i18n.relativeTimeLabel
import org.astravia.android.ui.work.WorkActions
import org.astravia.android.ui.work.workColors
import org.astravia.android.ui.work.workSessionTitle

/** The project icon, on project rows and session badges. */
val ProjectIcon: ImageVector = Icons.Outlined.Folder

/** The branch glyph, beside a session's worktree. */
val WorktreeIcon: ImageVector = Icons.AutoMirrored.Outlined.CallSplit

/**
 * What a session's row says about its worktree: the branch, or that it was deleted.
 * Null outside a worktree, and for a detached HEAD, which has no branch to name.
 */
@Composable
fun worktreeLabel(worktree: RemoteSessionWorktree?): String? =
    when {
        worktree == null -> null
        worktree.removed -> stringResource(Res.string.session_worktree_removed)
        else -> worktree.branch
    }

/**
 * The branch glyph and [worktreeLabel], beside a session's title. Capped in width so the
 * title keeps its room, and cut in the middle so a long branch keeps its prefix and its end.
 */
@Composable
fun WorktreeCaption(sessionId: String, worktree: RemoteSessionWorktree?, color: Color) {
    val label = worktreeLabel(worktree) ?: return
    Row(
        Modifier.widthIn(max = 128.dp).testTag("session.$sessionId.worktree"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(WorktreeIcon, contentDescription = null, tint = color, modifier = Modifier.size(12.dp))
        Text(
            label,
            style = MaterialTheme.typography.labelMedium,
            color = color,
            maxLines = 1,
            overflow = TextOverflow.MiddleEllipsis,
            modifier = Modifier.padding(start = 4.dp),
        )
    }
}

/**
 * A session's project and when it last moved, on one line: the folder icon, the name,
 * then the time. A conversation has no project, so only the time shows.
 */
@Composable
fun SessionProjectLine(sessionId: String, project: String?, time: String?, color: Color) {
    if (project == null && time == null) return
    Row(
        Modifier.testTag("session.$sessionId.meta"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (project != null) {
            Icon(
                ProjectIcon,
                contentDescription = null,
                tint = color,
                modifier = Modifier.size(12.dp).testTag("session.$sessionId.projectIcon"),
            )
            Text(
                project,
                style = MaterialTheme.typography.labelMedium,
                color = color,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = 4.dp).weight(1f, fill = false).testTag("session.$sessionId.project"),
            )
        }
        if (time != null) {
            Text(
                time,
                style = MaterialTheme.typography.labelMedium,
                color = color,
                maxLines = 1,
                modifier = Modifier.padding(start = if (project != null) 8.dp else 0.dp).testTag("session.$sessionId.time"),
            )
        }
    }
}

/**
 * A session as Home and a project's page list it: a pin, the title, then under the title
 * its project (folder icon, then the name) and when it last moved. Conversations name no
 * project, and a project's own page leaves it out. A status glyph sits by the title while
 * it needs a look, and the menu is at the right. A tap opens it; the menu pins, renames,
 * or deletes it.
 */
@Composable
fun SessionCard(
    session: RemoteSessionSummary,
    conversationCwd: String?,
    actions: WorkActions,
    onOpen: () -> Unit,
    onDelete: () -> Unit,
    onRename: () -> Unit,
    modifier: Modifier = Modifier,
    showsProject: Boolean = true,
    /** The session open beside the list. */
    selected: Boolean = false,
) {
    val colors = MaterialTheme.workColors
    var menu by remember { mutableStateOf(false) }
    val title = workSessionTitle(session.title)
    val project = session.projectName.takeIf { showsProject && it.isNotBlank() && session.projectCwd != conversationCwd }
    val time = session.updatedAt.takeIf { it > 0 }?.let { relativeTimeLabel(it) }
    val worktree = worktreeLabel(session.worktree)
    val status = statusLabel(session.status)
    val pinnedLabel = stringResource(Res.string.session_pinned)
    val pinLabel = stringResource(if (session.pinned) Res.string.session_unpin else Res.string.session_pin)
    val renameLabel = stringResource(Res.string.session_rename)
    val deleteLabel = stringResource(Res.string.session_delete)
    val moreLabel = stringResource(Res.string.chat_more)
    // Waiting on the user warms the whole row, not just its glyph.
    val background by animateColorAsState(
        when {
            selected -> colors.card2
            session.status == RemoteSessionStatus.WaitingInput -> colors.yellow.copy(alpha = 0.09f)
            else -> colors.yellow.copy(alpha = 0f)
        },
        AstraviaMotion.snappy(),
        label = "row warmth",
    )
    Row(modifier.fillMaxWidth().background(background), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier
                .weight(1f)
                .testTag("session.${session.id}")
                .springClickable(pressedScale = 0.98f, highlight = RectangleShape, onClick = onOpen)
                .semantics(mergeDescendants = true) {
                    contentDescription = listOfNotNull(title, status, pinnedLabel.takeIf { session.pinned }, project, worktree, time).joinToString(", ")
                    customActions =
                        listOf(
                            CustomAccessibilityAction(pinLabel) {
                                actions.setPinned(session.id, !session.pinned)
                                true
                            },
                            CustomAccessibilityAction(renameLabel) {
                                onRename()
                                true
                            },
                            CustomAccessibilityAction(deleteLabel) {
                                onDelete()
                                true
                            },
                        )
                }.padding(start = 20.dp, top = 10.dp, bottom = 10.dp),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (session.pinned) {
                Icon(
                    Icons.Filled.PushPin,
                    contentDescription = null,
                    tint = colors.yellow,
                    modifier = Modifier.padding(top = 5.dp).size(14.dp),
                )
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        title,
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = FontWeight.Medium,
                        // A session whose worktree was deleted can no longer open.
                        color = if (session.worktree?.removed == true) colors.ink2 else Color.Unspecified,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    WorktreeCaption(session.id, session.worktree, colors.ink2)
                }
                SessionProjectLine(session.id, project, time, colors.ink2)
            }
            StatusGlyph(session.status, modifier = Modifier.padding(top = 4.dp), size = 15.dp)
        }
        // Outside the row semantics, so the button stays a control of its own.
        Box(Modifier.padding(end = 4.dp)) {
            IconButton(onClick = { menu = true }, modifier = Modifier.testTag("session.${session.id}.more")) {
                Icon(Icons.Filled.MoreVert, contentDescription = moreLabel, tint = colors.ink2)
            }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(
                    text = { Text(pinLabel) },
                    leadingIcon = { Icon(if (session.pinned) Icons.Outlined.PushPin else Icons.Filled.PushPin, contentDescription = null) },
                    onClick = {
                        menu = false
                        actions.setPinned(session.id, !session.pinned)
                    },
                )
                DropdownMenuItem(
                    text = { Text(renameLabel) },
                    leadingIcon = { Icon(Icons.Outlined.Edit, contentDescription = null) },
                    onClick = {
                        menu = false
                        onRename()
                    },
                )
                DropdownMenuItem(
                    text = { Text(deleteLabel, color = colors.red) },
                    leadingIcon = { Icon(Icons.Filled.Delete, contentDescription = null, tint = colors.red) },
                    onClick = {
                        menu = false
                        onDelete()
                    },
                )
            }
        }
    }
}

/** Asks before deleting, since it removes the session on the desktop too. */
@Composable
fun SessionDeleteDialog(session: RemoteSessionSummary?, actions: WorkActions, onDismiss: () -> Unit) {
    if (session == null) return
    AstraviaConfirmDialog(
        title = stringResource(Res.string.session_delete_title),
        message = stringResource(Res.string.session_delete_message),
        confirmLabel = stringResource(Res.string.session_delete),
        onConfirm = {
            actions.delete(session.id)
            onDismiss()
        },
        onDismiss = onDismiss,
    )
}

/** Asks for a new title and sends it to the desktop. Kept by the screen, so the keyboard cannot dismiss it with the row. */
@Composable
fun SessionRenameDialog(session: RemoteSessionSummary?, actions: WorkActions, onDismiss: () -> Unit) {
    if (session == null) return
    var title by remember(session.id) { mutableStateOf(session.title) }
    AstraviaTextInputDialog(
        title = stringResource(Res.string.session_rename_title),
        value = title,
        label = stringResource(Res.string.session_name),
        onValueChange = { title = it },
        onConfirm = {
            actions.rename(session.id, title)
            onDismiss()
        },
        onDismiss = onDismiss,
    )
}

/**
 * The list's header: "Tasks", then a status menu and, on Home, the project picker. Each
 * icon fills in while it narrows the list, so a filtered list never passes for the whole.
 */
@Composable
fun FilterBar(
    filter: SessionFilter,
    waitingCount: Int,
    onChange: (SessionFilter) -> Unit,
    modifier: Modifier = Modifier,
    onPickProject: (() -> Unit)? = null,
) {
    val haptics = LocalHapticFeedback.current
    var menu by remember { mutableStateOf(false) }
    fun change(next: SessionFilter) {
        if (next != filter) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        onChange(next)
    }
    Row(
        modifier.fillMaxWidth().padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            stringResource(Res.string.home_tasks),
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        val statusName = filter.status?.let { groupTitle(it) } ?: stringResource(Res.string.work_status_all)
        Box {
            FilterIcon(Icons.AutoMirrored.Filled.Sort, stringResource(Res.string.home_filter_status), statusName, active = filter.status != null, tag = "filter.status") { menu = true }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                StatusOption(stringResource(Res.string.work_status_all), Icons.Outlined.Inbox, filter.status == null) {
                    menu = false
                    change(filter.withStatus(null))
                }
                SessionStatusGroup.entries.forEach { group ->
                    val count = if (group == SessionStatusGroup.Waiting && waitingCount > 0) "  $waitingCount" else ""
                    StatusOption(groupTitle(group) + count, groupIcon(group), filter.status == group) {
                        menu = false
                        change(filter.withStatus(group))
                    }
                }
            }
        }
        if (onPickProject != null) {
            FilterIcon(ProjectIcon, stringResource(Res.string.home_pick_project), null, active = filter.scope != ProjectScope.All, tag = "filter.project", onClick = onPickProject)
        }
    }
}

@Composable
private fun StatusOption(title: String, icon: ImageVector, chosen: Boolean, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(title) },
        leadingIcon = { Icon(icon, contentDescription = null) },
        trailingIcon = { if (chosen) Icon(Icons.Filled.Check, contentDescription = null) },
        onClick = onClick,
        modifier = Modifier.semantics { selected = chosen },
    )
}

@Composable
fun groupTitle(group: SessionStatusGroup): String =
    stringResource(
        when (group) {
            SessionStatusGroup.Waiting -> Res.string.work_group_waiting
            SessionStatusGroup.Processing -> Res.string.work_group_processing
            SessionStatusGroup.Done -> Res.string.work_group_done
        },
    )

private fun groupIcon(group: SessionStatusGroup): ImageVector =
    when (group) {
        SessionStatusGroup.Waiting -> Icons.Filled.QuestionMark
        SessionStatusGroup.Processing -> Icons.Filled.Sync
        SessionStatusGroup.Done -> Icons.Outlined.CheckCircle
    }

/** One of the header's filter icons: plain while it lets everything through, filled while it narrows. */
@Composable
private fun FilterIcon(icon: ImageVector, label: String, value: String?, active: Boolean, tag: String, onClick: () -> Unit) {
    val colors = MaterialTheme.workColors
    val fill by animateColorAsState(if (active) colors.pill else colors.card2, AstraviaMotion.snappy(), label = "filter fill")
    val ink by animateColorAsState(if (active) colors.pillInk else colors.ink2, AstraviaMotion.snappy(), label = "filter ink")
    Box(
        Modifier
            .size(38.dp)
            .clip(CircleShape)
            .background(fill)
            .springClickable(highlight = CircleShape, onClick = onClick)
            .semantics {
                contentDescription = label
                if (value != null) stateDescription = value
                selected = active
            }.testTag(tag),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, contentDescription = null, tint = ink, modifier = Modifier.size(18.dp)) }
}

/** A project in a list: its icon on a tile, its name, and how many sessions and how recent. */
@Composable
fun ProjectRow(project: ProjectDigest, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.workColors
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Box(
            Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).background(colors.card2),
            contentAlignment = Alignment.Center,
        ) { Icon(ProjectIcon, contentDescription = null, tint = colors.ink2, modifier = Modifier.size(22.dp)) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(project.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(projectDetail(project), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
    }
}

/** Its session count, and when it was last active if the phone has seen a session of it. */
@Composable
fun projectDetail(project: ProjectDigest): String {
    val count = pluralStringResource(Res.plurals.home_session_count, project.sessionCount, project.sessionCount)
    if (project.updatedAt <= 0) return count
    return "$count · ${stringResource(Res.string.home_updated, relativeTimeLabel(project.updatedAt))}"
}

/** The floating glass button that starts a session. */
@Composable
fun NewSessionButton(onClick: () -> Unit, modifier: Modifier = Modifier) {
    GlassCapsuleButton(
        text = stringResource(Res.string.new_session_title),
        onClick = onClick,
        icon = Icons.Filled.Add,
        modifier = modifier,
        height = 56.dp,
        tag = "home.newSession",
    )
}

/**
 * A sticky list header that has no background of its own until it pins; then the page
 * colour behind it fades out downward, so the rows slide away under it.
 */
@Composable
fun PinnedHeader(listState: LazyListState, key: Any, content: @Composable (Modifier) -> Unit) {
    val pinned by remember(listState) {
        derivedStateOf {
            val header = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }
            header != null && header.offset <= 0 && (listState.firstVisibleItemIndex > 0 || listState.firstVisibleItemScrollOffset > 0)
        }
    }
    val fade by animateFloatAsState(if (pinned) 1f else 0f, AstraviaMotion.snappy(), label = "pinned header")
    val page = MaterialTheme.astraviaExtra.pageBackground
    content(
        Modifier
            .drawBehind {
                if (fade > 0f) {
                    drawRect(
                        Brush.verticalGradient(0f to page, 0.7f to page, 1f to page.copy(alpha = 0f)),
                        size = size.copy(height = size.height + 24.dp.toPx()),
                        alpha = fade,
                    )
                }
            }.padding(vertical = 10.dp),
    )
}
