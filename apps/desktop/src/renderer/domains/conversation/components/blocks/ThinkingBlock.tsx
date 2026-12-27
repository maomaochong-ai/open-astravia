import { ThinkingBlock } from "@astravia-org/theme-ui/chat/ThinkingBlockView";
import { useTranslation } from "react-i18next";
import { useExpansion } from "../message-list/expansionStore";

interface ThinkingBlockProps {
	readonly id: string;
	readonly text: string;
	/** The model is still thinking; the row stays folded like a running tool call. */
	readonly pending?: boolean;
	readonly exportMode?: boolean;
	/** On its own between two texts: no icon, starts where the text does. */
	readonly plain?: boolean;
}

export function ThinkingBlockView({ id, text, pending = false, exportMode = false }: ThinkingBlockProps): JSX.Element {
	const { t } = useTranslation("chat");
	const [expanded, toggle] = useExpansion(`thinking:${id}`);
	const title = pending ? t("messageList.progressGroup.thinking") : t("thinkingBlock.title");
	return (
		<ThinkingBlock.Root exportMode={exportMode} expanded={expanded} onExpandedChange={toggle}>
			<ThinkingBlock.Frame>
				<ThinkingBlock.Trigger data-export-label-collapsed={title} data-export-label-expanded={title}>
					<ThinkingBlock.Icon pending={pending} />
					<ThinkingBlock.Title>{title}</ThinkingBlock.Title>
					{pending ? null : (
						<ThinkingBlock.LineCount>
							{t("thinkingBlock.lineCount", { count: text.split("\n").length })}
						</ThinkingBlock.LineCount>
					)}
					<ThinkingBlock.Chevron />
				</ThinkingBlock.Trigger>
				<ThinkingBlock.Content>{text}</ThinkingBlock.Content>
			</ThinkingBlock.Frame>
		</ThinkingBlock.Root>
	);
}

/** Work narration keeps the same behavior and layout but omits the technical line count. */
export function ConciseThinkingBlockView({
	id,
	text,
	pending = false,
	exportMode = false,
	plain = false,
}: ThinkingBlockProps): JSX.Element {
	const { t } = useTranslation("chat");
	const [expanded, toggle] = useExpansion(`thinking:${id}`);
	const title = t(pending ? "messageList.progressGroup.thinking" : "messageList.progressGroup.thinkingLabel");
	return (
		<ThinkingBlock.Root plain={plain} exportMode={exportMode} expanded={expanded} onExpandedChange={toggle}>
			<ThinkingBlock.Frame>
				<ThinkingBlock.Trigger data-export-label-collapsed={title} data-export-label-expanded={title}>
					{plain ? null : <ThinkingBlock.Icon pending={pending} />}
					<ThinkingBlock.Title pending={pending}>{title}</ThinkingBlock.Title>
					<ThinkingBlock.Chevron />
				</ThinkingBlock.Trigger>
				<ThinkingBlock.Content>{text}</ThinkingBlock.Content>
			</ThinkingBlock.Frame>
		</ThinkingBlock.Root>
	);
}
