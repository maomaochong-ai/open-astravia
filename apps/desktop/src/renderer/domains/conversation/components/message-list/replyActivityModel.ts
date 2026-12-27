import type { BotActivity } from "@astravia-org/theme-ui/shared/BotStatusAvatar";
import type { ContentBlock } from "@shared/store/atoms";

/** What a running reply is doing now; a tool still running wins over output written after it. */
export function selectReplyActivity(blocks: readonly ContentBlock[], text = ""): BotActivity {
	if (blocks.some((block) => block.type === "tool_call" && block.status === "pending")) return "tool";
	const last = blocks.at(-1);
	if (!last) return text.length > 0 ? "writing" : "waiting";
	if (last.type === "thinking") return "thinking";
	return last.type === "text" ? "writing" : "waiting";
}
