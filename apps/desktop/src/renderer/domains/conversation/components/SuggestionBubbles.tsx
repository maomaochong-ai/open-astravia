import {
	focusInputEditor,
	insertPlainText,
} from "@domains/conversation/components/input-bar/editor/inputEditorHandle";
import { SuggestionBubblesView } from "@astravia-org/theme-ui/chat";
import { useSuggestionBubblesModel } from "../hooks/useSuggestionBubblesModel";

interface SuggestionBubblesProps {
	/** 点击建议直发：以建议文本作为独立 prompt 立即发送。 */
	onSend: (overrideText?: string) => Promise<void>;
}

/**
 * 输入预测建议气泡：渲染在 MessageList 下方、InputBar 上方，垂直排列 0-2 个（第一条在输入框里）。
 *
 * 两条路径：点条目本体直接发；悬停浮出的「编辑」把建议填进输入框，让用户改完再发。
 * 建议为空时整块不渲染动画内容。
 */
export function SuggestionBubbles({ onSend }: SuggestionBubblesProps): JSX.Element {
	const model = useSuggestionBubblesModel();

	return (
		<SuggestionBubblesView
			suggestions={model.suggestions}
			sendTooltip={model.sendTooltip}
			editTooltip={model.editTooltip}
			// 编辑＝把建议插到光标处：输入框已有草稿时保留原文，用户只补需要的部分。
			onEdit={(text) => {
				insertPlainText(text);
				focusInputEditor();
			}}
			onSend={(text) => void onSend(text)}
		/>
	);
}
