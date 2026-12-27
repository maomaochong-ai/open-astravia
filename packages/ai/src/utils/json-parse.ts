import { parse as partialParse } from "partial-json";

/**
 * Attempts to parse potentially incomplete JSON during streaming.
 * Always returns a valid object, even if the JSON is incomplete.
 *
 * @param partialJson The partial JSON string from streaming
 * @returns Parsed object or empty object if parsing fails
 */
export function parseStreamingJson<T = any>(partialJson: string | undefined): T {
	if (!partialJson || partialJson.trim() === "") {
		return {} as T;
	}

	// Try standard parsing first (fastest for complete JSON)
	try {
		return JSON.parse(partialJson) as T;
	} catch {
		// Try partial-json for incomplete JSON
		try {
			const result = partialParse(partialJson);
			return (result ?? {}) as T;
		} catch {
			// If all parsing fails, return empty object
			return {} as T;
		}
	}
}

export type ToolArgumentsParse =
	| { readonly ok: true; readonly value: Record<string, unknown> }
	| { readonly ok: false };

/** 最终化工具参数：只接受完整 JSON 对象；空串视为无参数 `{}`。不做任何修补。 */
export function parseToolArgumentsStrict(raw: string | undefined): ToolArgumentsParse {
	if (raw === undefined || raw.trim() === "") return { ok: true, value: {} };
	try {
		const value: unknown = JSON.parse(raw);
		return typeof value === "object" && value !== null && !Array.isArray(value)
			? { ok: true, value: value as Record<string, unknown> }
			: { ok: false };
	} catch {
		return { ok: false };
	}
}
