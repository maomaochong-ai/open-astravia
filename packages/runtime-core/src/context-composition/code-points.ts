/** 数 code point，不建数组；代理对算一个字符，结果与 `Array.from(text).length` 一致。 */
export function countCodePoints(text: string): number {
	let count = 0;
	for (let index = 0; index < text.length; index += 1) {
		count += 1;
		const code = text.charCodeAt(index);
		if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
			const next = text.charCodeAt(index + 1);
			if (next >= 0xdc00 && next <= 0xdfff) index += 1;
		}
	}
	return count;
}
