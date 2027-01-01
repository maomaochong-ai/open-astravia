package org.astravia.android.ui.home

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.outlined.Cancel
import androidx.compose.material.icons.outlined.DesktopWindows
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.QrCodeScanner
import androidx.compose.material.icons.outlined.FilterAltOff
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.jetbrains.compose.resources.stringResource
import org.astravia.android.domain.remote.RemoteSessionSummary
import org.astravia.android.domain.remote.link.LinkIndicator
import org.astravia.android.domain.work.HomeSearch
import org.astravia.android.domain.work.MirrorState
import org.astravia.android.domain.work.ProjectDigest
import org.astravia.android.domain.work.SessionFilter
import org.astravia.android.domain.work.SessionStatusGroup
import org.astravia.android.resources.Res
import org.astravia.android.resources.app_name
import org.astravia.android.resources.cancel
import org.astravia.android.resources.close
import org.astravia.android.resources.computers
import org.astravia.android.resources.home_connect_computer
import org.astravia.android.resources.home_no_results
import org.astravia.android.resources.home_no_results_hint
import org.astravia.android.resources.home_search
import org.astravia.android.resources.home_search_placeholder
import org.astravia.android.resources.new_session_title
import org.astravia.android.resources.remote_control
import org.astravia.android.resources.settings_title
import org.astravia.android.resources.work_clear_filters
import org.astravia.android.resources.work_empty
import org.astravia.android.resources.work_empty_description
import org.astravia.android.resources.work_empty_filtered
import org.astravia.android.resources.work_empty_filtered_description
import org.astravia.android.resources.work_kind_project
import org.astravia.android.ui.design.GlassCircleButton
import org.astravia.android.ui.design.GlassSurface
import org.astravia.android.ui.design.AstraviaMotion
import org.astravia.android.ui.design.edgeFade
import org.astravia.android.ui.design.springClickable
import org.astravia.android.ui.navigation.PlatformBackHandler
import org.astravia.android.ui.shell.LocalHomeBeside
import org.astravia.android.ui.theme.astraviaExtra
import org.astravia.android.ui.work.WorkActions
import org.astravia.android.ui.work.workColors

/** One of Home's ways in, above the sessions. */
/** One of Home's ways in; `detail` says where it leads, on the right, such as the project a new session starts in. */
data class HomeEntry(val icon: ImageVector, val title: String, val tag: String, val onClick: () -> Unit, val detail: String? = null)

/**
 * The drawer over the slot (the iPhone's `HomeView`): the Astravia title stays at the top,
 * with the link-status chip on its right and Close at the far end. Under that, a short
 * list of ways in and every session, beneath a status filter that sticks to the top.
 * Search and Settings float at the bottom, and Search opens its field there, folding the
 * top bar and the ways in away and listing matching projects above the matching sessions.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun HomeScreen(
    state: MirrorState,
    filter: SessionFilter,
    onFilterChange: (SessionFilter) -> Unit,
    actions: WorkActions,
    entries: List<HomeEntry>,
    onClose: () -> Unit,
    onOpenSession: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    onOpenSettings: () -> Unit,
    onRefresh: suspend () -> Unit,
    onRefreshProjects: suspend () -> Unit,
    onReconnect: () -> Unit,
    onPair: () -> Unit,
    /** The session in the slot, marked in the list while Home stays beside it. */
    selected: String? = null,
) {
    var query by rememberSaveable { mutableStateOf("") }
    var searchActive by rememberSaveable { mutableStateOf(false) }
    val searching = searchActive || query.isNotEmpty()
    var deleting by remember { mutableStateOf<RemoteSessionSummary?>(null) }
    var renaming by remember { mutableStateOf<RemoteSessionSummary?>(null) }
    var pickingProject by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    val rows =
        remember(state.sessions, filter, state.conversationCwd, query) {
            filter.apply(state.sessions, state.conversationCwd).filter { HomeSearch.matches(it, query) }
        }
    val projects =
        remember(state.sessions, state.projects, state.conversationCwd, query, searching) {
            if (!searching) emptyList() else ProjectDigest.all(state.sessions, state.projects, state.conversationCwd).filter { HomeSearch.matches(it, query) }
        }
    val waitingCount = remember(state.sessions) { state.count(SessionStatusGroup.Waiting) }
    val glow = MaterialTheme.workColors.glow

    fun endSearch() {
        query = ""
        searchActive = false
        focus.clearFocus()
    }
    PlatformBackHandler(enabled = searching, onBack = ::endSearch)

    Box(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.astraviaExtra.pageBackground)
            // A soft light at the top that scrolls away with the list, kept within the page.
            .clipToBounds()
            .drawBehind {
                val scrolled = if (listState.firstVisibleItemIndex == 0) listState.firstVisibleItemScrollOffset.toFloat() else size.height
                val radius = 420.dp.toPx()
                val center = Offset(size.width / 2, -scrolled)
                // Wider than tall, as the iPhone stretches it; the gradient reaches clear by its own edge.
                scale(scaleX = 1.6f, scaleY = 1f, pivot = center) {
                    drawCircle(Brush.radialGradient(listOf(glow, glow.copy(alpha = 0f)), center = center, radius = radius), radius = radius, center = center)
                }
            },
    ) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            AnimatedVisibility(
                visible = !searching,
                enter = expandVertically(AstraviaMotion.snappy()) + fadeIn(AstraviaMotion.snappy()),
                exit = shrinkVertically(AstraviaMotion.snappy()) + fadeOut(AstraviaMotion.snappy()),
            ) {
                Row(
                    Modifier.fillMaxWidth().padding(start = 20.dp, end = 16.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        stringResource(Res.string.app_name),
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.semantics { heading() },
                    )
                    LinkPill(
                        state.paired,
                        state.link,
                        onReconnect,
                        onPair,
                        unlinked = state.unlinked,
                        compact = true,
                        modifier = Modifier.padding(start = 8.dp),
                    )
                    Spacer(Modifier.weight(1f))
                    // Nothing to close while Home stays beside the slot.
                    if (!LocalHomeBeside.current) GlassCircleButton(Icons.Filled.Close, stringResource(Res.string.close), onClick = onClose, tag = "home.close")
                }
            }
            PullToRefreshBox(
                isRefreshing = refreshing,
                onRefresh = {
                    scope.launch {
                        refreshing = true
                        try {
                            onRefresh()
                        } finally {
                            refreshing = false
                        }
                    }
                },
                modifier = Modifier.weight(1f),
            ) {
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize().edgeFade(top = 0.dp, bottom = 96.dp).testTag("home.list"),
                    contentPadding = PaddingValues(bottom = 120.dp),
                ) {
                    if (searching) {
                        projectResults(projects, onOpenProject)
                    } else {
                        items(entries, key = { it.tag }) { entry -> EntryRow(entry, Modifier.animateItem()) }
                        item(key = "entries.end") { Spacer(Modifier.height(8.dp)) }
                    }
                    stickyHeader(key = "filters") {
                        PinnedHeader(listState, key = "filters") { modifier ->
                        FilterBar(
                            filter = filter,
                            waitingCount = waitingCount,
                            onChange = onFilterChange,
                            onPickProject = { pickingProject = true },
                            modifier = modifier,
                        )
                        }
                    }
                    items(rows, key = { it.id }) { session ->
                        SessionCard(
                            session = session,
                            conversationCwd = state.conversationCwd,
                            actions = actions,
                            onOpen = { onOpenSession(session.id) },
                            onDelete = { deleting = session },
                            onRename = { renaming = session },
                            selected = session.id == selected,
                            modifier = Modifier.animateItem(fadeInSpec = null, fadeOutSpec = null, placementSpec = AstraviaMotion.snappy()),
                        )
                    }
                    if (rows.isEmpty()) {
                        item(key = "empty") {
                            EmptyState(state, filter, query, onClearFilters = { onFilterChange(SessionFilter()) })
                        }
                    }
                }
            }
        }
        HomeBottomBar(
            searching = searching,
            query = query,
            onQueryChange = { query = it },
            onStartSearch = { searchActive = true },
            onEndSearch = ::endSearch,
            canSearch = state.sessions.isNotEmpty(),
            onOpenSettings = onOpenSettings,
            modifier = Modifier.align(Alignment.BottomCenter),
        )
    }
    SessionDeleteDialog(deleting, actions) { deleting = null }
    SessionRenameDialog(renaming, actions) { renaming = null }
    if (pickingProject) {
        ProjectSheet(
            state = state,
            selection = filter.scope,
            offersAll = true,
            onPick = { onFilterChange(filter.withScope(it)) },
            onRefreshProjects = onRefreshProjects,
            onDismiss = { pickingProject = false },
        )
    }
}

/** A way in: an icon and a label, no background. */
@Composable
private fun EntryRow(entry: HomeEntry, modifier: Modifier = Modifier) {
    Row(
        modifier
            .fillMaxWidth()
            .springClickable(pressedScale = 0.97f, onClick = entry.onClick)
            .padding(horizontal = 20.dp, vertical = 10.dp)
            .testTag(entry.tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Icon(entry.icon, contentDescription = null, modifier = Modifier.size(24.dp))
        Text(entry.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
        entry.detail?.let {
            Text(
                it,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = 160.dp).testTag("${entry.tag}.detail"),
            )
        }
    }
}

/** Projects whose name matches, above the matching sessions. */
private fun LazyListScope.projectResults(projects: List<ProjectDigest>, onOpenProject: (String) -> Unit) {
    if (projects.isEmpty()) return
    item(key = "projects.title") {
        Text(
            stringResource(Res.string.work_kind_project),
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(start = 20.dp, top = 12.dp, bottom = 4.dp),
        )
    }
    items(projects, key = { "project:${it.cwd}" }) { project ->
        ProjectRow(
            project,
            Modifier
                .fillMaxWidth()
                .springClickable(pressedScale = 0.98f) { onOpenProject(project.cwd) }
                .padding(horizontal = 20.dp, vertical = 4.dp)
                .testTag("search.project.${project.cwd}"),
        )
    }
}

@Composable
private fun EmptyState(state: MirrorState, filter: SessionFilter, query: String, onClearFilters: () -> Unit) {
    when {
        state.sessions.isEmpty() -> {
            // Nothing to say until the list has come back, or the link has failed.
            if (state.sessionsLoaded || LinkIndicator.of(state.link) == LinkIndicator.Offline) {
                Unavailable(Icons.Outlined.Inbox, stringResource(Res.string.work_empty), stringResource(Res.string.work_empty_description))
            }
        }
        query.isNotBlank() ->
            Unavailable(Icons.Filled.Search, stringResource(Res.string.home_no_results, query.trim()), stringResource(Res.string.home_no_results_hint))
        else ->
            Unavailable(Icons.Outlined.FilterAltOff, stringResource(Res.string.work_empty_filtered), stringResource(Res.string.work_empty_filtered_description)) {
                TextButton(onClick = onClearFilters, modifier = Modifier.testTag("filter.clear")) {
                    Text(stringResource(Res.string.work_clear_filters))
                }
            }
    }
}

/** A centred message where a list is empty, with its one action (iOS's `ContentUnavailableView`). */
@Composable
fun Unavailable(icon: ImageVector, title: String, description: String, action: (@Composable () -> Unit)? = null) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 40.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(icon, contentDescription = null, modifier = Modifier.size(44.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        Text(description, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        if (action != null) Box(Modifier.padding(top = 4.dp)) { action() }
    }
}

/**
 * The bar floating over the list's end: Search and Settings on the right; while
 * searching, the search field in their place, lifted above the keyboard.
 */
@Composable
private fun HomeBottomBar(
    searching: Boolean,
    query: String,
    onQueryChange: (String) -> Unit,
    onStartSearch: () -> Unit,
    onEndSearch: () -> Unit,
    canSearch: Boolean,
    onOpenSettings: () -> Unit,
    modifier: Modifier = Modifier,
) {
    AnimatedContent(
        searching,
        modifier = modifier.fillMaxWidth().navigationBarsPadding().imePadding().padding(start = 16.dp, end = 16.dp, bottom = 8.dp),
        transitionSpec = { fadeIn(AstraviaMotion.snappy()) togetherWith fadeOut(AstraviaMotion.snappy()) },
        label = "home bottom bar",
    ) { open ->
        if (open) {
            SearchField(query, onQueryChange, onEndSearch)
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Spacer(Modifier.weight(1f))
                // Nothing to search until there is a session.
                GlassCircleButton(Icons.Filled.Search, stringResource(Res.string.home_search), onClick = onStartSearch, size = 56.dp, enabled = canSearch, tag = "home.search")
                GlassCircleButton(Icons.Outlined.Settings, stringResource(Res.string.settings_title), onClick = onOpenSettings, size = 56.dp, tag = "home.settings")
            }
        }
    }
}

@Composable
private fun SearchField(query: String, onQueryChange: (String) -> Unit, onCancel: () -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        GlassSurface(Modifier.weight(1f).height(48.dp), shape = CircleShape) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Filled.Search, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    if (query.isEmpty()) {
                        Text(stringResource(Res.string.home_search_placeholder), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                    }
                    BasicTextField(
                        value = query,
                        onValueChange = onQueryChange,
                        singleLine = true,
                        textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                        cursorBrush = SolidColor(MaterialTheme.colorScheme.onSurface),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { }),
                        modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag("home.searchField"),
                    )
                }
                if (query.isNotEmpty()) {
                    Icon(
                        Icons.Outlined.Cancel,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(20.dp).springClickable { onQueryChange("") },
                    )
                }
            }
        }
        TextButton(onClick = onCancel, modifier = Modifier.testTag("home.searchCancel")) {
            Text(stringResource(Res.string.cancel), color = MaterialTheme.colorScheme.onSurface)
        }
    }
}

/** Home's way to the computer's screen. */
@Composable
fun remoteEntry(onClick: () -> Unit) = HomeEntry(Icons.Outlined.DesktopWindows, stringResource(Res.string.remote_control), "home.remote", onClick)

/** Home's way to pair. [computerName] is the paired computer, shown on the right. */
@Composable
fun connectComputerEntry(computerName: String? = null, onClick: () -> Unit) =
    HomeEntry(Icons.Outlined.QrCodeScanner, stringResource(Res.string.home_connect_computer), "home.connect", onClick, detail = computerName)

/** Home's way to switch between paired computers. */
@Composable
fun computersEntry(computerName: String? = null, onClick: () -> Unit) =
    HomeEntry(Icons.Outlined.DesktopWindows, stringResource(Res.string.computers), "home.desktops", onClick, detail = computerName)

/**
 * The name beside [connectComputerEntry]: the paired computer's, and nothing while unpaired
 * or when the record has no name. An earlier computer can still be remembered after unpairing.
 */
fun connectComputerDetail(paired: Boolean, desktopName: String?): String? =
    desktopName?.takeIf { paired && it.isNotBlank() }

/**
 * Home's menu, in the order it is shown: a new session, connecting a computer,
 * then the computer's screen once it can be reached.
 */
@Composable
fun homeEntries(
    projectName: String?,
    computerName: String?,
    onNewSession: () -> Unit,
    onConnect: () -> Unit,
    onRemote: (() -> Unit)?,
    onComputers: (() -> Unit)? = null,
): List<HomeEntry> =
    listOfNotNull(
        newSessionEntry(projectName, onNewSession),
        connectComputerEntry(computerName, onConnect),
        onComputers?.let { computersEntry(computerName, it) },
        onRemote?.let { remoteEntry(it) },
    )

/** Home's standard way in: a blank New Session. */
@Composable
fun newSessionEntry(project: String? = null, onClick: () -> Unit) =
    HomeEntry(Icons.Outlined.EditNote, stringResource(Res.string.new_session_title), "home.newSession", onClick, detail = project)
