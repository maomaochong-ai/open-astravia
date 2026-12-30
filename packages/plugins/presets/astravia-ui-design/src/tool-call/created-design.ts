import type { PluginToolCallSlotToolCall } from "@astravia-org/plugin-sdk";
import { designName } from "../header/canvas-header-action";

/** 与 `astravia_design_create` 的 `product` 枚举一致；不从 product-size 引，免得把整张尺寸表带进入口。 */
const PRODUCTS = ["mobile", "desktop", "watch", "landing", "slide", "poster"] as const;
type ProductType = (typeof PRODUCTS)[number];

interface Size {
	width: number;
	height: number;
}

/** 「新建设计」这一行要显示的内容，从 `astravia_design_create` 的参数与结果里取。 */
export interface CreatedDesign {
	state: "creating" | "created" | "failed" | "cancelled";
	name: string | null;
	product: ProductType | null;
	size: Size | null;
	astraviaDesignPath: string | null;
	error: string | null;
}

function recordOf(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function textOf(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

function sizeOf(value: unknown): Size | null {
	const { width, height } = recordOf(value);
	return typeof width === "number" && typeof height === "number" && width > 0 && height > 0 ? { width, height } : null;
}

function productOf(value: unknown): ProductType | null {
	return PRODUCTS.find((product) => product === value) ?? null;
}

/** 结果不是 JSON 对象时（宿主报的错、中断说明）返回 null，由调用方当普通文字处理。 */
function parseResult(result: string | undefined): Record<string, unknown> | null {
	if (!result) return null;
	try {
		const parsed: unknown = JSON.parse(result);
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? recordOf(parsed) : null;
	} catch {
		return null;
	}
}

export function createdDesignOf(call: PluginToolCallSlotToolCall): CreatedDesign {
	const result = parseResult(call.result);
	const astraviaDesignPath = textOf(result?.astraviaDesignPath);
	// 参数不对时工具正常返回 `ok: false`，调用本身仍算成功。
	const failed = call.status === "error" || call.isError === true || result?.ok === false;
	const state =
		call.status === "pending" ? "creating" : call.status === "cancelled" ? "cancelled" : failed ? "failed" : "created";
	return {
		state,
		name: astraviaDesignPath ? designName(astraviaDesignPath) : textOf(call.args.name),
		product: productOf(call.args.product),
		size: sizeOf(result?.defaultFrameSize) ?? sizeOf(call.args.frameSize),
		astraviaDesignPath,
		error: state === "failed" ? (textOf(result?.error) ?? (result ? null : textOf(call.result))) : null,
	};
}
