package org.astravia.android.ui.work

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.UnfoldMore
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.jetbrains.compose.resources.stringResource
import org.astravia.android.domain.remote.link.LinkIndicator
import org.astravia.android.domain.work.MirrorState
import org.astravia.android.domain.work.ModelChoice
import org.astravia.android.domain.work.ProjectScope
import org.astravia.android.domain.work.decodeTarget
import org.astravia.android.domain.work.encode
import org.astravia.android.domain.work.PromptDraft
import org.astravia.android.resources.Res
import org.astravia.android.resources.chat_composer_placeholder
import org.astravia.android.resources.chat_model
import org.astravia.android.resources.new_session_default_model
import org.astravia.android.resources.new_session_greeting
import org.astravia.android.resources.new_session_location
import org.astravia.android.resources.new_session_subtitle
import org.astravia.android.resources.new_session_title
import org.astravia.android.resources.space_main
import org.astravia.android.resources.work_conversation
import org.astravia.android.ui.design.GlassSurface
import org.astravia.android.ui.design.AstraviaMotion
import org.astravia.android.ui.design.springClickable
import org.astravia.android.ui.home.LinkPill
import org.astravia.android.ui.home.ProjectIcon
import org.astravia.android.ui.home.ProjectSheet
import org.astravia.android.ui.media.imageBitmapFromPixels
import org.astravia.android.ui.shell.DrawerButton
import kotlin.math.ceil
import kotlin.math.min

/**
 * The root slot with no session in it (the iPhone's `NewSessionView`): a blank page for
 * starting one in a conversation or a project. Two large centred lines greet near the top
 * over astravia.com's pixel sky. Until the desktop answers, the link pill stands where the composer
 * goes. Sending opens the chat at once; the desktop creates the session behind it.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun NewSessionScreen(
    state: MirrorState,
    draft: PromptDraft,
    onDraftChange: (PromptDraft) -> Unit,
    initialTarget: ProjectScope.Target,
    /** What a failed start had, put back so nothing typed or chosen is lost. */
    restored: NewSessionStart?,
    onPrepare: suspend () -> Unit,
    onStart: (NewSessionStart) -> Unit,
    onOpenHome: () -> Unit,
    onClearError: () -> Unit,
    onReconnect: () -> Unit = {},
    onPair: () -> Unit = {},
    onRefreshProjects: suspend () -> Unit = {},
    /** Refreshes the skills a prompt in the given project may reference. */
    onLoadSkills: (String?) -> Unit = {},
) {
    var target by rememberSaveable(stateSaver = TargetSaver) { mutableStateOf(restored?.target ?: initialTarget) }
    // A workspace the desktop no longer has starts in the main one.
    val place = state.workspaces.startTarget(target)
    val projectCwd = (place as? ProjectScope.Project)?.cwd
    // Starts on what was used last on this desktop; empty keeps the desktop's default model and level.
    val initial =
        remember(restored, state.lastModelChoice, state.newSessionModels) {
            restored?.modelChoice ?: state.lastModelChoice.available(state.newSessionModels)
        }
    var modelKey by rememberSaveable { mutableStateOf(initial.modelKey) }
    var thinkingLevel by rememberSaveable { mutableStateOf(initial.thinkingLevel) }
    val choice = remember(modelKey, thinkingLevel) { ModelChoice(modelKey, thinkingLevel) }
    // A remembered model the desktop has since dropped falls back to its default.
    LaunchedEffect(state.newSessionModels) {
        val kept = ModelChoice(modelKey, thinkingLevel).available(state.newSessionModels)
        modelKey = kept.modelKey
        thinkingLevel = kept.thinkingLevel
    }
    val offline = LinkIndicator.of(state.link) == LinkIndicator.Offline
    val focus = LocalFocusManager.current

    LaunchedEffect(restored) { restored?.let { onDraftChange(it.draft) } }
    LaunchedEffect(state.online) { if (state.online) onPrepare() }

    Box(Modifier.fillMaxSize().testTag("newSession")) {
        WelcomeBackdrop()
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 16.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                DrawerButton(onOpenHome)
                ModelMenu(state, choice) { next ->
                    modelKey = next.modelKey
                    thinkingLevel = next.thinkingLevel
                }
            }
            Column(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .springClickable(pressedScale = 1f, role = null) { focus.clearFocus() }
                    .padding(horizontal = 24.dp)
                    .padding(top = 12.dp, bottom = 12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                // A little below the bar; gives way when the keyboard or a sideways phone leaves no room.
                Spacer(Modifier.weight(1f, fill = false).height(48.dp))
                BotAvatar(size = 40.dp, asleep = offline)
                Spacer(Modifier.height(18.dp))
                Greeting()
                LocationChip(state, place, onRefreshProjects, Modifier.padding(top = 18.dp)) { target = it }
            }
            AnimatedContent(
                state.online,
                transitionSpec = { fadeIn(AstraviaMotion.snappy()) togetherWith fadeOut(AstraviaMotion.snappy()) },
                contentAlignment = Alignment.BottomCenter,
                label = "composer or link",
            ) { online ->
                if (online) {
                    Composer(
                        draft = draft,
                        onDraftChange = onDraftChange,
                        placeholder = stringResource(Res.string.chat_composer_placeholder),
                        onSend = { sent -> onStart(NewSessionStart(sent, place, choice)) },
                        containerColor = Color.Transparent,
                        skills = ComposerSkills(state.skillCatalog(projectCwd), { onLoadSkills(projectCwd) }, state::skillName),
                    )
                } else {
                    Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 12.dp), contentAlignment = Alignment.Center) {
                        LinkPill(state.paired, state.link, onReconnect, onPair, unlinked = state.unlinked)
                    }
                }
            }
        }
    }
    MirrorErrorDialog(state.lastError, onClearError)
}

/** Two large centred lines, the second lit in the backdrop's colours. */
@Composable
private fun Greeting() {
    val colors = MaterialTheme.workColors
    val greeting = stringResource(Res.string.new_session_greeting)
    val subtitle = stringResource(Res.string.new_session_subtitle)
    val style = TextStyle(fontSize = 34.sp, lineHeight = 40.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
    Column(Modifier.semantics(mergeDescendants = true) { heading() }, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(greeting, style = style)
        Text(subtitle, style = style.copy(brush = Brush.linearGradient(listOf(colors.greetingStart, colors.greetingEnd))))
    }
}

/** Where the chat keeps its model, so both pages switch it in the same place. */
@Composable
private fun ModelMenu(state: MirrorState, choice: ModelChoice, onChoose: (ModelChoice) -> Unit) {
    val options = state.newSessionModels
    var picking by remember { mutableStateOf(false) }
    val picked = remember(options, choice.modelKey) { options.firstOrNull { it.key == choice.modelKey }?.name }
    val name = picked ?: stringResource(Res.string.new_session_default_model)
    val text = choice.thinkingLevel?.let { "$name · ${levelLabel(it)}" } ?: name
    val label = stringResource(Res.string.chat_model)
    // A kept list can still be browsed offline; the sheet waits for one that is on its way.
    ModelTitle(
        title = stringResource(Res.string.new_session_title),
        detail = text,
        online = state.online,
        picks = options.isNotEmpty(),
        enabled = state.online || options.isNotEmpty(),
        onClick = { picking = true },
        description = "$label: $text",
        modifier = Modifier.testTag("newSession.model"),
        detailColor = MaterialTheme.workColors.ink2,
    )
    if (picking) ModelSheet(options, choice, onChoose, onDismiss = { picking = false }, offersDefault = true)
}

/** A glass chip naming where the session will start; it opens the project sheet. */
@Composable
private fun LocationChip(
    state: MirrorState,
    place: ProjectScope.Target,
    onRefreshProjects: suspend () -> Unit,
    modifier: Modifier = Modifier,
    onChoose: (ProjectScope.Target) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    val conversation = stringResource(Res.string.work_conversation)
    val mainName = stringResource(Res.string.space_main)
    val workspaces = state.workspaces
    val name =
        remember(place, state.projects, state.sessions, workspaces, mainName, conversation) {
            when (place) {
                is ProjectScope.Project -> {
                    val cwd = place.cwd
                    state.projects.firstOrNull { it.cwd == cwd }?.name
                        ?: state.sessions.firstOrNull { it.projectCwd == cwd }?.projectName
                        ?: cwd.trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\')
                }
                // With custom workspaces the chip says which one the conversation lands in.
                is ProjectScope.Conversations ->
                    if (workspaces.hasCustom) "${workspaces.space(place.spaceId)?.name ?: mainName} · $conversation" else conversation
            }
        }
    val label = stringResource(Res.string.new_session_location)
    GlassSurface(
        modifier
            .height(40.dp)
            .springClickable(highlight = CircleShape) { picking = true }
            .semantics { contentDescription = "$label: $name" }
            .testTag("newSession.location"),
        shape = CircleShape,
    ) {
        Row(Modifier.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(if (place is ProjectScope.Project) ProjectIcon else Icons.Outlined.ChatBubbleOutline, contentDescription = null, modifier = Modifier.size(16.dp))
            Text(name, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 200.dp))
            Icon(Icons.Filled.UnfoldMore, contentDescription = null, modifier = Modifier.size(14.dp))
        }
    }
    if (picking) {
        ProjectSheet(
            state = state,
            selection = place,
            onPick = { scope -> onChoose(scope.startTarget) },
            onDismiss = { picking = false },
            onRefreshProjects = onRefreshProjects,
        )
    }
}

/**
 * astravia.com's sky ([WelcomeSky]) over the page: held whole behind the greeting, then
 * fading out so the composer sits on the plain page. It appears once as the page opens,
 * after the first frames have settled so the animation is not spent while the app is still
 * busy starting, and then holds still.
 */
@Composable
private fun WelcomeBackdrop() {
    val page = MaterialTheme.colorScheme.background
    val dark = page.luminance() < 0.5f
    val lit = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        repeat(6) { withFrameNanos { } }
        lit.animateTo(1f, tween(800, easing = FastOutSlowInEasing))
    }
    Box(
        Modifier
            .fillMaxSize()
            .background(page)
            .drawWithCache {
                val grain = WelcomeSky.GRAIN.dp.roundToPx().coerceAtLeast(1)
                // Whole cells only, so every painted pixel stays square.
                val columns = ceil(size.width / grain).toInt()
                val rows = (min(size.height * 0.62f, 560.dp.toPx()) / grain).toInt()
                val sky = if (columns > 0 && rows > 0) imageBitmapFromPixels(WelcomeSky.pixels(columns, rows, dark, solid = 0.4), columns, rows) else null
                onDrawBehind {
                    if (sky != null && lit.value > 0f) {
                        drawImage(sky, dstSize = IntSize(columns * grain, rows * grain), alpha = lit.value, filterQuality = FilterQuality.None)
                    }
                }
            },
    )
}

private val TargetSaver: Saver<ProjectScope.Target, String> = Saver(save = { it.encode() }, restore = { decodeTarget(it) })
