import type { EcosystemHookRuntime } from "@astravia/ecosystem-adapter/hooks";
import type { ReplyReview, ReplyReviewContext, ReplyReviewer } from "@astravia/runtime-core/kernel";

/** Lets `AssistantMessagePreCommit` hooks decide whether a finished reply may be shown and stored. */
export class CodingAgentReplyReviewHookReviewer implements ReplyReviewer {
	constructor(private readonly hookRuntime: Pick<EcosystemHookRuntime, "openAssistantReplyReview">) {}

	async open(context: ReplyReviewContext): Promise<ReplyReview | undefined> {
		const review = await this.hookRuntime.openAssistantReplyReview(context.signal);
		if (!review) return undefined;
		return async (candidate, rejections) => {
			const rejection = await review(
				{
					assistantMessage: candidate.content
						.filter((block) => block.type === "text")
						.map(({ text }) => text)
						.join("\n"),
					toolCalls: candidate.content
						.filter((block) => block.type === "toolCall")
						.map(({ id, name, arguments: toolInput }) => ({ toolUseId: id, toolName: name, toolInput })),
				},
				rejections,
			);
			return rejection ? { action: "reject", ...rejection } : { action: "accept" };
		};
	}
}
