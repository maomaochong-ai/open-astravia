package org.astravia.android.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Inventory2
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.jetbrains.compose.resources.pluralStringResource
import org.jetbrains.compose.resources.stringResource
import org.astravia.android.domain.work.MirrorState
import org.astravia.android.domain.work.ProjectDigest
import org.astravia.android.domain.work.ProjectPicker
import org.astravia.android.domain.work.ProjectScope
import org.astravia.android.domain.work.Workspaces
import org.astravia.android.domain.remote.RemoteSpaceIcon
import org.astravia.android.resources.Res
import org.astravia.android.resources.home_all_sessions
import org.astravia.android.resources.home_no_results
import org.astravia.android.resources.home_no_results_hint
import org.astravia.android.resources.home_pick_project
import org.astravia.android.resources.home_search
import org.astravia.android.resources.home_session_count
import org.astravia.android.resources.space_all_sessions
import org.astravia.android.resources.space_main
import org.astravia.android.resources.work_conversation
import org.astravia.android.resources.work_kind_project
import org.astravia.android.ui.design.AstraviaSheet
import org.astravia.android.ui.design.horizontalEdgeFade
import org.astravia.android.ui.design.springClickable
import org.astravia.android.ui.work.workColors

/**
 * The one place a project is chosen, rising from the bottom (the iPhone's
 * `ProjectSheet`): the desktop's conversations and every project, most recently active
 * first, with a search. New Session picks where to start; Home's filter adds a first row
 * for every session. It asks the desktop for projects the phone has no session for yet.
 */
@Composable
fun ProjectSheet(
    state: MirrorState,
    selection: ProjectScope,
    onPick: (ProjectScope) -> Unit,
    onDismiss: () -> Unit,
    offersAll: Boolean = false,
    onRefreshProjects: (suspend () -> Unit)? = null,
) {
    var query by remember { mutableStateOf("") }
    val searching = query.isNotBlank()
    val workspaces = state.workspaces
    val chosen = workspaces.normalize(selection)
    // Tapping a workspace only changes what is listed; the choice is made on a row.
    var viewed by remember { mutableStateOf(workspaces.shown(chosen, ProjectDigest.all(state.sessions, state.projects, state.conversationCwd))) }
    val viewedSpace = workspaces.resolve(viewed)
    val rows = remember(state.sessions, state.projects, state.conversationCwd, viewedSpace, query) { ProjectPicker.rows(state, viewedSpace, query) }
    val mainName = stringResource(Res.string.space_main)
    LaunchedEffect(state.online) { if (state.online) onRefreshProjects?.invoke() }

    AstraviaSheet(onDismiss = onDismiss, title = stringResource(Res.string.home_pick_project)) { close ->
        fun pick(scope: ProjectScope) {
            onPick(scope)
            close()
        }
        SheetSearchField(query, { query = it }, Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
        LazyColumn(
            Modifier.fillMaxWidth().navigationBarsPadding(),
            contentPadding = PaddingValues(horizontal = ListSidePadding, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (!searching) {
                if (offersAll) {
                    item(key = "all") {
                        Group {
                            ScopeRow(Icons.Outlined.Inventory2, stringResource(Res.string.home_all_sessions), count(rows.allSessions), chosen == ProjectScope.All, "projectSheet.all") {
                                pick(ProjectScope.All)
                            }
                        }
                    }
                }
                if (workspaces.hasCustom) {
                    item(key = "switcher") { WorkspaceSwitcher(workspaces, viewedSpace, mainName) { viewed = it } }
                }
                item(key = "scopes") {
                    Group {
                        if (offersAll && workspaces.hasCustom) {
                            ScopeRow(
                                SpaceIcons.vector(workspaces.space(viewedSpace)?.icon ?: MAIN_ICON) ?: Icons.Outlined.Inventory2,
                                stringResource(Res.string.space_all_sessions),
                                count(rows.workspaceSessions),
                                chosen == ProjectScope.Space(viewedSpace),
                                "projectSheet.space.$viewedSpace",
                            ) {
                                pick(ProjectScope.Space(viewedSpace))
                            }
                        }
                        ScopeRow(Icons.Outlined.ChatBubbleOutline, stringResource(Res.string.work_conversation), count(rows.conversations), chosen == ProjectScope.Conversations(viewedSpace), "projectSheet.conversations") {
                            pick(ProjectScope.Conversations(viewedSpace))
                        }
                    }
                }
            }
            if (rows.projects.isNotEmpty()) {
                item(key = "projects.title") {
                    Text(
                        stringResource(Res.string.work_kind_project),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(start = 12.dp, top = 8.dp),
                    )
                }
                item(key = "projects") {
                    Group {
                        rows.projects.forEach { project ->
                            // Search spans every workspace, so each hit says where it lives.
                            val detail =
                                if (searching && workspaces.hasCustom) "${workspaces.space(workspaces.resolve(project.spaceId))?.name ?: mainName} · ${projectDetail(project)}" else projectDetail(project)
                            ScopeRow(ProjectIcon, project.name, detail, chosen == ProjectScope.Project(project.cwd), "projectSheet.${project.cwd}") {
                                pick(ProjectScope.Project(project.cwd))
                            }
                        }
                    }
                }
            } else if (searching) {
                item(key = "none") { Unavailable(Icons.Filled.Search, stringResource(Res.string.home_no_results, query.trim()), stringResource(Res.string.home_no_results_hint)) }
            }
        }
    }
}

/** The list's side padding, which the workspace switcher reaches over. */
private val ListSidePadding = 16.dp

/** The main workspace's icon is the desktop's `home`; it has no entry in the desktop's list. */
private val MAIN_ICON = RemoteSpaceIcon("solar", "home")

/** The workspaces side by side, the main one first; flat, the chosen one on the card colour. */
@Composable
private fun WorkspaceSwitcher(workspaces: Workspaces, viewed: String, mainName: String, onView: (String) -> Unit) {
    // Reaches out over the list's side padding to the sheet's edges and fades there, so chips
    // slide away softly instead of being cut at the padding; at rest they sit where they did.
    Row(
        Modifier
            .fillMaxWidth()
            .layout { measurable, constraints ->
                val bleed = ListSidePadding.roundToPx()
                val placeable = measurable.measure(constraints.copy(minWidth = constraints.minWidth + bleed * 2, maxWidth = constraints.maxWidth + bleed * 2))
                layout(constraints.maxWidth, placeable.height) { placeable.place(-bleed, 0) }
            }
            .horizontalEdgeFade(ListSidePadding)
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = ListSidePadding + 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        workspaces.ids.forEach { id ->
            val space = workspaces.space(id)
            WorkspaceChip(space?.icon ?: MAIN_ICON, space?.name ?: mainName, id == viewed, "projectSheet.workspace.$id") { onView(id) }
        }
    }
}

@Composable
private fun WorkspaceChip(icon: RemoteSpaceIcon, name: String, chosen: Boolean, tag: String, onClick: () -> Unit) {
    val colors = MaterialTheme.workColors
    val shape = RoundedCornerShape(10.dp)
    Row(
        Modifier
            .clip(shape)
            .background(if (chosen) colors.card2 else Color.Transparent)
            .springClickable(pressedScale = 0.97f, highlight = shape, onClick = onClick)
            .semantics { selected = chosen }
            .padding(horizontal = 12.dp, vertical = 8.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        SpaceIconView(icon, 18.dp, tint = if (chosen) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            name,
            style = MaterialTheme.typography.labelLarge,
            color = if (chosen) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 140.dp),
        )
    }
}

@Composable
private fun count(sessions: Int): String = pluralStringResource(Res.plurals.home_session_count, sessions, sessions)

/** Rows on one rounded card, like an iOS inset list section. */
@Composable
private fun Group(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(MaterialTheme.colorScheme.surface)) { content() }
}

@Composable
private fun ScopeRow(icon: ImageVector, title: String, detail: String, chosen: Boolean, tag: String, onClick: () -> Unit) {
    val colors = MaterialTheme.workColors
    Row(
        Modifier
            .fillMaxWidth()
            .springClickable(pressedScale = 0.98f, onClick = onClick)
            .semantics { selected = chosen }
            .padding(horizontal = 14.dp, vertical = 10.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(colors.card2), contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = null, tint = colors.ink2, modifier = Modifier.size(20.dp))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
        if (chosen) Icon(Icons.Filled.Check, contentDescription = null, modifier = Modifier.size(20.dp))
    }
}

/** A search field inside a sheet, on the card colour. */
@Composable
fun SheetSearchField(query: String, onQueryChange: (String) -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier
            .fillMaxWidth()
            .height(40.dp)
            .clip(CircleShape)
            .background(MaterialTheme.workColors.card2)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Icons.Filled.Search, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(18.dp))
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (query.isEmpty()) Text(stringResource(Res.string.home_search), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            BasicTextField(
                value = query,
                onValueChange = onQueryChange,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                cursorBrush = SolidColor(MaterialTheme.colorScheme.onSurface),
                modifier = Modifier.fillMaxWidth().testTag("projectSheet.search"),
            )
        }
    }
}
