package org.astravia.android.ui.work

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import org.jetbrains.compose.resources.stringResource
import org.astravia.android.domain.work.MirrorState
import org.astravia.android.resources.Res
import org.astravia.android.resources.session_delete
import org.astravia.android.resources.session_worktree_removed
import org.astravia.android.resources.session_worktree_removed_message
import org.astravia.android.ui.home.WorktreeIcon
import org.astravia.android.ui.shell.DrawerButton
import org.astravia.android.ui.theme.astraviaExtra

/**
 * In place of the chat of a session whose worktree was deleted: the desktop can no longer
 * open it, so its history is not fetched. Says why, and offers to delete it; once deleted,
 * the slot moves on as it does for any session that goes away.
 */
@Composable
fun RemovedWorktreeScreen(sessionId: String, state: MirrorState, actions: WorkActions, onOpenHome: () -> Unit) {
    val colors = MaterialTheme.workColors
    val id = state.resolve(sessionId)
    var deleting by remember(id) { mutableStateOf(false) }
    // A failed delete reports an error; the button comes back for another try.
    LaunchedEffect(state.lastError) { if (state.lastError != null) deleting = false }

    Column(Modifier.fillMaxSize().background(MaterialTheme.astraviaExtra.pageBackground).statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            DrawerButton(onOpenHome)
        }
        Column(
            Modifier.weight(1f).fillMaxWidth().padding(horizontal = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Icon(WorktreeIcon, contentDescription = null, tint = colors.ink2, modifier = Modifier.size(40.dp))
            Text(
                stringResource(Res.string.session_worktree_removed),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 20.dp),
            )
            Text(
                stringResource(Res.string.session_worktree_removed_message),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 8.dp),
            )
            TextButton(
                onClick = {
                    deleting = true
                    actions.delete(id)
                },
                enabled = state.online && !deleting,
                colors = ButtonDefaults.textButtonColors(contentColor = colors.red),
                modifier = Modifier.padding(top = 20.dp).testTag("removedWorktree.delete"),
            ) {
                Icon(Icons.Filled.Delete, contentDescription = null, modifier = Modifier.size(18.dp))
                Text(stringResource(Res.string.session_delete), modifier = Modifier.padding(start = 6.dp))
            }
        }
    }

    MirrorErrorDialog(state.lastError, actions::clearError)
}
