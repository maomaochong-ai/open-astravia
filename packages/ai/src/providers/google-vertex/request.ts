import type { ThinkingLevel } from "@google/genai";
import type { ModelCallRequest } from "../../runtime/language-model-adapter.js";
import { buildGoogleGenerateContentParams } from "../google-stream/request.js";
import type { GoogleThinkingLevel } from "../google-stream/thinking.js";
import type { GoogleVertexOptions } from "./options.js";

const thinkingLevelMap: Record<GoogleThinkingLevel, ThinkingLevel> = {
	THINKING_LEVEL_UNSPECIFIED: "THINKING_LEVEL_UNSPECIFIED" as ThinkingLevel,
	MINIMAL: "MINIMAL" as ThinkingLevel,
	LOW: "LOW" as ThinkingLevel,
	MEDIUM: "MEDIUM" as ThinkingLevel,
	HIGH: "HIGH" as ThinkingLevel,
};

export function buildGoogleVertexParams(request: ModelCallRequest<"google-vertex", GoogleVertexOptions>) {
	return buildGoogleGenerateContentParams(
		request.model,
		request.context,
		request.options,
		(level) => thinkingLevelMap[level as GoogleThinkingLevel],
	);
}
