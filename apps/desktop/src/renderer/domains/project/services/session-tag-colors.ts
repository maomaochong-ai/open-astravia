import { type ConversationTagsSnapshot, conversationTagIds } from "../../../../shared/conversation-tags";

/** 会话行首的标签色点；没有标签时为 undefined，行首照常显示图标。 */
export function sessionTagColors(
	tags: ConversationTagsSnapshot,
	colorByTagId: ReadonlyMap<string, string>,
	sessionPath: string,
): readonly string[] | undefined {
	const colors: string[] = [];
	for (const id of conversationTagIds(tags, sessionPath)) {
		const color = colorByTagId.get(id);
		if (color) colors.push(color);
	}
	return colors.length > 0 ? colors : undefined;
}
