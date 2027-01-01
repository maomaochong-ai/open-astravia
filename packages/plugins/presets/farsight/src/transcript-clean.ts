import { cleanTranscript } from "./local-stt";

/**
 * 语音转写进入指令解析前的确定性清理（不依赖模型）：
 * 1. 去掉零宽/方向控制符、多余空白，压缩中文词间空格（SenseVoice 常输出「打开 设置」）；
 * 2. 去掉句首语气词与句尾常见 ASR 幻听；
 * 3. 修正少量高频、无歧义的同音词，降低指令误判。
 * 保留「停」等单字紧急指令。
 */
const LEADING_FILLER = /^(?:(?:嗯+|呃+|额+|啊+|哦+|噢+)[，,。.、\s]*)+/u;
const TRAILING_HALLUCINATION = /(?:[，,。.\s]*(?:谢谢观看|感谢观看|请订阅|点赞|字幕|谢谢大家))$/u;
const SPACE_BETWEEN_CJK = /([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g;
const ZERO_WIDTH_OR_BIDI = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;
const COMMON_ASR_TERMS: ReadonlyArray<readonly [RegExp, string]> = [
	[/谷哥|古歌|股歌|骨歌/g, "谷歌"],
	[/摆渡|白度|百渡/g, "百度"],
	[/币应|毕应|必英/g, "必应"],
];

export function sanitizeVoiceTranscript(raw: string): string {
	let text = raw
		.replace(ZERO_WIDTH_OR_BIDI, "")
		.replace(/[\u00a0\u3000]/g, " ")
		.replace(/\r?\n+/g, " ")
		.trim();
	if (!text) return "";
	text = cleanTranscript(text);
	if (!text) return "";
	text = text.replace(LEADING_FILLER, "").replace(TRAILING_HALLUCINATION, "").trim();
	if (!text) return "";
	for (const [pattern, replacement] of COMMON_ASR_TERMS) text = text.replace(pattern, replacement);
	text = text.replace(SPACE_BETWEEN_CJK, "$1").replace(/\s{2,}/g, " ").trim();
	const bare = text.replace(/[。！!.,，？?、；;：:\s]/g, "");
	if (!bare || (bare.length <= 1 && bare !== "停")) return "";
	return text;
}
