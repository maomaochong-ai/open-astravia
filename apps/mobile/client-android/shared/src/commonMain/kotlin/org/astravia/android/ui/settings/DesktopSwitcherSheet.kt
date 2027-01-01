package org.astravia.android.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.DesktopWindows
import androidx.compose.material.icons.outlined.QrCodeScanner
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.jetbrains.compose.resources.stringResource
import org.astravia.android.domain.remote.link.LinkIndicator
import org.astravia.android.domain.work.DesktopOverview
import org.astravia.android.resources.Res
import org.astravia.android.resources.computers
import org.astravia.android.resources.settings_current_computer
import org.astravia.android.resources.settings_switch_computer_hint
import org.astravia.android.resources.work_settings_rescan
import org.astravia.android.resources.work_settings_unpair
import org.astravia.android.ui.components.AstraviaConfirmDialog
import org.astravia.android.ui.design.AstraviaSheet
import org.astravia.android.ui.design.springClickable
import org.astravia.android.ui.theme.astraviaExtra
import org.astravia.android.ui.work.describe
import org.astravia.android.ui.work.workColors

/**
 * Lists every paired computer with its live link state. Selecting one switches
 * what the app shows; all the others stay connected in the background.
 */
@Composable
fun DesktopSwitcherSheet(
    desktops: List<DesktopOverview>,
    onSelect: (String) -> Unit,
    onUnpair: (String) -> Unit,
    onPair: () -> Unit,
    onDismiss: () -> Unit,
) {
    var unpairTarget by remember { mutableStateOf<String?>(null) }
    AstraviaSheet(onDismiss = onDismiss, title = stringResource(Res.string.computers)) { close ->
        Column(
            Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            desktops.forEach { desktop ->
                val link = LinkIndicator.of(desktop.link)
                val rowShape = RoundedCornerShape(16.dp)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(rowShape)
                        .background(MaterialTheme.workColors.card2)
                        .springClickable(pressedScale = 0.99f, highlight = rowShape) {
                            onSelect(desktop.id)
                            close()
                        }
                        .testTag("desktops.row.${desktop.id}")
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(
                        Icons.Outlined.DesktopWindows,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.size(24.dp),
                    )
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            desktop.name,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            describe(link),
                            style = MaterialTheme.typography.bodySmall,
                            color = if (link == LinkIndicator.Online) MaterialTheme.workColors.green else MaterialTheme.workColors.ink2,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (desktop.current) {
                        Icon(
                            Icons.Filled.Check,
                            contentDescription = stringResource(Res.string.settings_current_computer),
                            tint = MaterialTheme.workColors.green,
                            modifier = Modifier.size(20.dp),
                        )
                    } else {
                        TextButton(onClick = { unpairTarget = desktop.id }) {
                            Text(stringResource(Res.string.work_settings_unpair), color = MaterialTheme.workColors.red)
                        }
                    }
                }
            }
            Text(
                stringResource(Res.string.settings_switch_computer_hint),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.workColors.ink2,
                modifier = Modifier.padding(horizontal = 2.dp, vertical = 2.dp),
            )
            TextButton(
                onClick = {
                    close()
                    onPair()
                },
                modifier = Modifier.fillMaxWidth().background(MaterialTheme.astraviaExtra.pageBackground, RoundedCornerShape(12.dp)).testTag("desktops.pair"),
            ) {
                Icon(Icons.Outlined.QrCodeScanner, contentDescription = null, modifier = Modifier.size(18.dp))
                Text(
                    stringResource(Res.string.work_settings_rescan),
                    modifier = Modifier.padding(start = 8.dp),
                    color = MaterialTheme.colorScheme.onSurface,
                )
            }
        }
    }
    val target = unpairTarget
    if (target != null) {
        AstraviaConfirmDialog(
            title = stringResource(Res.string.work_settings_unpair),
            message = stringResource(Res.string.work_settings_unpair_confirm),
            confirmLabel = stringResource(Res.string.work_settings_unpair),
            onConfirm = {
                unpairTarget = null
                onUnpair(target)
            },
            onDismiss = { unpairTarget = null },
        )
    }
}
