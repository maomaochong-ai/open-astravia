/**
 * Claude 4.6 thinks adaptively when `thinking` is omitted, so turning thinking off needs an explicit
 * `{ type: "disabled" }`. Later models such as claude-opus-5-5 reject that value and accept only
 * adaptive thinking or no `thinking` field. No version boundary is published, so a model joins this
 * set the first time it rejects `disabled`, and later requests to it omit the field instead.
 */
const modelsRejectingDisabledThinking = new Set<string>();

export function canDisableThinking(modelId: string): boolean {
	return !modelsRejectingDisabledThinking.has(modelId);
}

export function rememberDisabledThinkingRejected(modelId: string): void {
	modelsRejectingDisabledThinking.add(modelId);
}

export function isDisabledThinkingRejection(error: unknown): boolean {
	return error instanceof Error && /requires adaptive thinking/i.test(error.message);
}
