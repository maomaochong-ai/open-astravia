/**
 * 画廊封面「该不该重新合成」的判据。
 *
 * 封面只取决于三样东西：有哪些 frame、各自的位置尺寸、各自基础层是哪一版内容。画布上
 * 别的状态变化——选中、平移、缩放、按需层的高倍块落地——都会触发重渲染或通知，但封面
 * 画出来一模一样，不该为此再跑一次合成。
 */

/** 封面输入的键：键相同，合成结果就相同。`versionOf` 是基础层内容的版本，没截齐为 null。 */
export function coverInputsKey(
	astraviaDesignPath: string,
	frames: readonly { id: string; x: number; y: number; width: number; height: number }[],
	versionOf: (frameId: string) => string | null,
): string {
	const parts = [astraviaDesignPath];
	for (const frame of frames) {
		parts.push(`${frame.id}@${frame.x},${frame.y},${frame.width}x${frame.height}#${versionOf(frame.id) ?? "-"}`);
	}
	return parts.join("\n");
}
