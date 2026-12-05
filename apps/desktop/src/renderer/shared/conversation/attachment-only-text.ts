/**
 * 只发附件、图片或截图而没写字时，替用户填给模型的正文：prompt 要求正文非空。
 * 这句话不是用户写的，会随消息落盘，所以显示和「编辑」回填时都要去掉。
 */
export const ATTACHMENT_ONLY_PROMPT_TEXT = "(see attached content)";

/** 消息正文里用户自己写的部分；只有占位正文时为空串。 */
export function userAuthoredText(text: string): string {
	return text === ATTACHMENT_ONLY_PROMPT_TEXT ? "" : text;
}
