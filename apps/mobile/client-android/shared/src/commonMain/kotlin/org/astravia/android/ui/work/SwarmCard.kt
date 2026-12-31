package org.astravia.android.ui.work

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.jetbrains.compose.resources.stringResource
import org.astravia.android.core.nowEpochMs
import org.astravia.android.domain.swarm.PixelBee
import org.astravia.android.domain.swarm.SwarmMember
import org.astravia.android.domain.swarm.SwarmMemberState
import org.astravia.android.domain.swarm.SwarmRoster
import org.astravia.android.resources.Res
import org.astravia.android.resources.swarm_more
import org.astravia.android.resources.swarm_retired_header
import org.astravia.android.resources.swarm_stop
import org.astravia.android.resources.swarm_title
import org.astravia.android.ui.design.AstraviaSheet
import org.astravia.android.ui.i18n.resolve
import org.astravia.android.ui.theme.astraviaExtra

@Composable
private fun beeInk(): BadgeInk = BadgeInk(MaterialTheme.colorScheme.onBackground, MaterialTheme.workColors.red, MaterialTheme.astraviaExtra.secondaryText)

private val CardShape = RoundedCornerShape(8.dp)

/**
 * The session's swarm: its bees, one summary line, and, while it runs, Stop. Read-only: what
 * needs a decision says so and waits for the computer. Tapping opens the member list.
 */
@Composable
fun SwarmCard(roster: SwarmRoster, onStop: () -> Unit, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    val colors = MaterialTheme.workColors
    val dark = MaterialTheme.colorScheme.background.luminance() < 0.5f
    val ink = beeInk()
    val notice = roster.notice
    Column(
        modifier
            .fillMaxWidth()
            .clip(CardShape)
            .background(colors.card2)
            .clickable { open = true }
            .padding(start = 16.dp, end = 8.dp, top = 12.dp, bottom = 12.dp)
            .testTag("swarm.card"),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(Res.string.swarm_title), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            if (roster.canStop) {
                TextButton(onClick = onStop, modifier = Modifier.testTag("swarm.stop")) { Text(stringResource(Res.string.swarm_stop), color = colors.red) }
            }
        }
        // The badge pokes a little above and right of each bee, so the row keeps room for it.
        Row(Modifier.padding(top = 6.dp, end = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            roster.beeRow.forEach { member -> PixelBeeView(member.state, member.colorIndex, dark, colors.card2, ink) }
            if (roster.overflow > 0) {
                Text(stringResource(Res.string.swarm_more, roster.overflow), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.astraviaExtra.secondaryText)
            }
        }
        val summary = roster.summary.map { it.resolve() }.joinToString(" · ")
        Text(summary, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.astraviaExtra.secondaryText, modifier = Modifier.padding(top = 10.dp, end = 8.dp))
        if (notice != null) {
            Text(notice.resolve(), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 6.dp, end = 8.dp).testTag("swarm.notice"))
        }
    }
    if (open) SwarmSheet(roster, onDismiss = { open = false })
}

/** Every member with its state, progress and spend; retired ones in a group of their own. */
@Composable
private fun SwarmSheet(roster: SwarmRoster, onDismiss: () -> Unit) {
    val dark = MaterialTheme.colorScheme.background.luminance() < 0.5f
    val surface = MaterialTheme.astraviaExtra.pageBackground
    val ink = beeInk()
    // How long a wait has lasted moves on while the list is open.
    var now by remember { mutableLongStateOf(nowEpochMs()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000)
            now = nowEpochMs()
        }
    }
    AstraviaSheet(onDismiss = onDismiss, title = stringResource(Res.string.swarm_title), expanded = true) {
        LazyColumn(Modifier.testTag("swarm.members")) {
            roster.notice?.let { notice ->
                item(key = "notice") {
                    Text(notice.resolve(), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
                }
            }
            items(roster.active, key = { it.name }) { MemberRow(it, now, dark, surface, ink) }
            if (roster.retired.isNotEmpty()) {
                item(key = "retired") {
                    Text(
                        stringResource(Res.string.swarm_retired_header, roster.retired.size),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.astraviaExtra.secondaryText,
                        modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 4.dp),
                    )
                }
                items(roster.retired, key = { it.name }) { MemberRow(it, now, dark, surface, ink) }
            }
        }
    }
}

@Composable
private fun MemberRow(member: SwarmMember, now: Long, dark: Boolean, surface: Color, ink: BadgeInk) {
    val text = SwarmRoster.text(member.state, now)
    val muted = MaterialTheme.astraviaExtra.secondaryText
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        PixelBeeView(member.state, member.colorIndex, dark, surface, ink)
        Column(Modifier.weight(1f).padding(start = 14.dp)) {
            Text("@${member.name}", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val line = listOfNotNull(text.state, text.detail).map { it.resolve() }.joinToString(" · ")
            Text(line, style = MaterialTheme.typography.bodyMedium, color = muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
            member.todo?.let { todo ->
                Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f).height(3.dp).background(MaterialTheme.workColors.card2)) {
                        val color = Color(0xFF000000.toInt() or if (member.state == SwarmMemberState.Retired) PixelBee.retiredColor else PixelBee.workerColor(member.colorIndex))
                        Box(Modifier.fillMaxWidth(todo.fraction).height(3.dp).background(color))
                    }
                    Text("${todo.done}/${todo.total}", style = MaterialTheme.typography.labelMedium, color = muted, modifier = Modifier.padding(start = 8.dp))
                }
            }
        }
        Text(SwarmRoster.formatCost(member.costTotal), style = MaterialTheme.typography.bodyMedium, color = muted, modifier = Modifier.padding(start = 12.dp))
    }
}
