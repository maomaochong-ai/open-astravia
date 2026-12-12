import { UserMessage } from "../../conversation-view";

/**
 * A user message in a Team timeline. Same parts as the active session's bubble
 * (edit / fork / copy / delete), minus the pieces that only exist for a single
 * session: no saved annotations, and branch switching stays hidden until the
 * Team projection carries sibling-branch metadata.
 */
export function TeamUserMessage() {
	return (
		<UserMessage.Root>
			<UserMessage.Actions>
				<UserMessage.ActionBar>
					<UserMessage.EditAction />
					<UserMessage.ForkAction />
					<UserMessage.CopyAction />
				</UserMessage.ActionBar>
				<UserMessage.BranchSwitcher />
			</UserMessage.Actions>
			<UserMessage.DeleteCommand />
		</UserMessage.Root>
	);
}
