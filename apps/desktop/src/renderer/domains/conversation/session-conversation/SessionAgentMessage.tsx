import { AgentMessage } from "../conversation-view";

/**
 * A reply in the active session: its work and text, then copy, usage, the
 * next-prompt prediction status and time, then the cards it produced.
 */
export function SessionAgentMessage() {
	return (
		<AgentMessage.Root>
			<AgentMessage.Header />
			<div>
				<AgentMessage.Content />
			</div>
			<AgentMessage.StreamingIndicator />
			<AgentMessage.Actions>
				<AgentMessage.ActionBar>
					<AgentMessage.CopyAction />
					<AgentMessage.TokenUsage />
					<AgentMessage.PredictingStatus />
					<AgentMessage.Time />
					<AgentMessage.Timing />
				</AgentMessage.ActionBar>
			</AgentMessage.Actions>
			<AgentMessage.Cards />
		</AgentMessage.Root>
	);
}
