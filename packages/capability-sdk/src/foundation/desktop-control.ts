import { type Static, Type } from "@sinclair/typebox";
import { createCapabilityCatalog } from "../catalog.js";
import { CAPABILITY_LAYERS, defineCapability } from "../contracts.js";
import {
	defineCapabilityInputSchema,
	defineCapabilityNoInputSchema,
	defineCapabilityNoOutputSchema,
	defineCapabilityOutputSchema,
} from "../schema.js";

/**
 * 桌面操控（computer use）Foundation Capability。
 *
 * 操控目标分两级：`own-window` 是 Astravia 自有窗口（免屏幕录制权限），`frontmost` 是其他应用
 * （跨应用：点击/打字需「辅助功能」，看屏需「屏幕录制」）。宿主拥有元素树/截屏/动作执行/权限，
 * 插件只通过 `ctx.desktopControl` facade 消费，不拥有原生权限或元素树的所有权。
 */

const desktopTargetType = Type.Union([Type.Literal("own-window"), Type.Literal("frontmost")]);

const desktopElementType = Type.Object({
	/** 元素编号（`press #N` 的 N）。 */
	n: Type.Integer({ minimum: 0 }),
	role: Type.String({ minLength: 1 }),
	name: Type.Optional(Type.String()),
	value: Type.Optional(Type.String()),
	disabled: Type.Optional(Type.Boolean()),
	/** 归一化 0..1000 视口坐标。 */
	x: Type.Integer({ minimum: 0, maximum: 1000 }),
	y: Type.Integer({ minimum: 0, maximum: 1000 }),
	w: Type.Integer({ minimum: 0, maximum: 1000 }),
	h: Type.Integer({ minimum: 0, maximum: 1000 }),
});

const desktopPointType = Type.Object({
	x: Type.Integer({ minimum: 0, maximum: 1000 }),
	y: Type.Integer({ minimum: 0, maximum: 1000 }),
});

const desktopPermissionKindType = Type.Union([
	Type.Literal("microphone"),
	Type.Literal("accessibility"),
	Type.Literal("screen-recording"),
]);

const desktopElementSnapshotInputType = Type.Object({
	target: desktopTargetType,
	interactiveOnly: Type.Optional(Type.Boolean()),
	/** 新任务首次观察：允许重新绑定前台目标窗口。 */
	fresh: Type.Optional(Type.Boolean()),
});

const desktopElementSnapshotType = Type.Object({
	target: desktopTargetType,
	revision: Type.Integer({ minimum: 0 }),
	elements: Type.Array(desktopElementType, { maxItems: 2048 }),
});

const desktopScreenSnapshotInputType = Type.Object({
	target: desktopTargetType,
});

const desktopScreenSnapshotType = Type.Object({
	target: desktopTargetType,
	revision: Type.Integer({ minimum: 0 }),
	dataUrl: Type.String({ pattern: "^data:image/(png|jpeg);base64," }),
});

const desktopActionType = Type.Union([
	Type.Object({
		type: Type.Literal("click"),
		element: Type.Optional(Type.Integer({ minimum: 0 })),
		point: Type.Optional(desktopPointType),
	}),
	Type.Object({
		type: Type.Literal("double"),
		element: Type.Optional(Type.Integer({ minimum: 0 })),
		point: Type.Optional(desktopPointType),
	}),
	Type.Object({
		type: Type.Literal("type"),
		text: Type.String({ minLength: 1 }),
		element: Type.Optional(Type.Integer({ minimum: 0 })),
	}),
	Type.Object({ type: Type.Literal("key"), combo: Type.String({ minLength: 1 }) }),
	Type.Object({
		type: Type.Literal("scroll"),
		dx: Type.Optional(Type.Integer()),
		dy: Type.Optional(Type.Integer()),
		point: Type.Optional(desktopPointType),
	}),
	Type.Object({ type: Type.Literal("drag"), from: desktopPointType, to: desktopPointType }),
	Type.Object({
		type: Type.Literal("wait"),
		milliseconds: Type.Optional(Type.Integer({ minimum: 0, maximum: 120_000 })),
	}),
]);

const desktopActInputType = Type.Object({
	target: desktopTargetType,
	/** 动作依据的快照修订号；宿主拒绝过期引用。 */
	snapshotRevision: Type.Optional(Type.Integer({ minimum: 0 })),
	action: desktopActionType,
});

const desktopActionResultType = Type.Object({
	target: desktopTargetType,
	revision: Type.Integer({ minimum: 0 }),
	output: Type.Optional(Type.String()),
});

const desktopLaunchAppInputType = Type.Object({
	name: Type.String({ minLength: 1, maxLength: 128 }),
});

const desktopLaunchAppResultType = Type.Object({
	launched: Type.Boolean(),
	message: Type.Optional(Type.String()),
});

const desktopCloseAppInputType = Type.Object({
	name: Type.String({ minLength: 1, maxLength: 128 }),
});

const desktopCloseAppResultType = Type.Object({
	closed: Type.Boolean(),
	message: Type.Optional(Type.String()),
});

const desktopOverlayBoxType = Type.Object({
	x: Type.Integer({ minimum: 0, maximum: 1000 }),
	y: Type.Integer({ minimum: 0, maximum: 1000 }),
	w: Type.Integer({ minimum: 0, maximum: 1000 }),
	h: Type.Integer({ minimum: 0, maximum: 1000 }),
});

const desktopOverlayAnnotationType = Type.Object({
	kind: Type.Union([Type.Literal("point"), Type.Literal("box"), Type.Literal("step"), Type.Literal("target")]),
	point: Type.Optional(desktopPointType),
	box: Type.Optional(desktopOverlayBoxType),
	label: Type.Optional(Type.String({ maxLength: 200 })),
	step: Type.Optional(Type.Integer({ minimum: 1, maximum: 999 })),
});

const desktopOverlayInputType = Type.Object({
	target: desktopTargetType,
	annotations: Type.Array(desktopOverlayAnnotationType, { maxItems: 32 }),
	answer: Type.Optional(Type.String({ maxLength: 1000 })),
});

const desktopPermissionStatusType = Type.Object({
	supported: Type.Boolean(),
	microphone: Type.Boolean(),
	accessibility: Type.Boolean(),
	screenRecording: Type.Boolean(),
});

const desktopPermissionRequestInputType = Type.Object({
	permission: desktopPermissionKindType,
});

const desktopPermissionRequestResultType = Type.Object({
	granted: Type.Boolean(),
	message: Type.Optional(Type.String()),
});

export type DesktopTarget = Static<typeof desktopTargetType>;
export type DesktopElement = Readonly<Static<typeof desktopElementType>>;
export type DesktopPoint = Readonly<Static<typeof desktopPointType>>;
export type DesktopPermissionKind = Static<typeof desktopPermissionKindType>;
export type DesktopElementSnapshotInput = Readonly<Static<typeof desktopElementSnapshotInputType>>;
export type DesktopElementSnapshot = Readonly<Static<typeof desktopElementSnapshotType>>;
export type DesktopScreenSnapshotInput = Readonly<Static<typeof desktopScreenSnapshotInputType>>;
export type DesktopScreenSnapshot = Readonly<Static<typeof desktopScreenSnapshotType>>;
export type DesktopAction = Readonly<Static<typeof desktopActionType>>;
export type DesktopActInput = Readonly<Static<typeof desktopActInputType>>;
export type DesktopActionResult = Readonly<Static<typeof desktopActionResultType>>;
export type DesktopLaunchAppInput = Readonly<Static<typeof desktopLaunchAppInputType>>;
export type DesktopLaunchAppResult = Readonly<Static<typeof desktopLaunchAppResultType>>;
export type DesktopCloseAppInput = Readonly<Static<typeof desktopCloseAppInputType>>;
export type DesktopCloseAppResult = Readonly<Static<typeof desktopCloseAppResultType>>;
export type DesktopOverlayBox = Readonly<Static<typeof desktopOverlayBoxType>>;
export type DesktopOverlayAnnotation = Readonly<Static<typeof desktopOverlayAnnotationType>>;
export type DesktopOverlayInput = Readonly<Static<typeof desktopOverlayInputType>>;
export type DesktopPermissionStatus = Readonly<Static<typeof desktopPermissionStatusType>>;
export type DesktopPermissionRequestInput = Readonly<Static<typeof desktopPermissionRequestInputType>>;
export type DesktopPermissionRequestResult = Readonly<Static<typeof desktopPermissionRequestResultType>>;

const elementSnapshotInput = defineCapabilityInputSchema(desktopElementSnapshotInputType, { clean: true });
const screenSnapshotInput = defineCapabilityInputSchema(desktopScreenSnapshotInputType, { clean: true });
const actInput = defineCapabilityInputSchema(desktopActInputType, { clean: true });
const launchAppInput = defineCapabilityInputSchema(desktopLaunchAppInputType, { clean: true });
const closeAppInput = defineCapabilityInputSchema(desktopCloseAppInputType, { clean: true });
const overlayInput = defineCapabilityInputSchema(desktopOverlayInputType, { clean: true });
const permissionRequestInput = defineCapabilityInputSchema(desktopPermissionRequestInputType, { clean: true });

const elementSnapshotOutput = defineCapabilityOutputSchema(desktopElementSnapshotType, { clean: true });
const screenSnapshotOutput = defineCapabilityOutputSchema(desktopScreenSnapshotType, { clean: true });
const actionResultOutput = defineCapabilityOutputSchema(desktopActionResultType, { clean: true });
const launchAppOutput = defineCapabilityOutputSchema(desktopLaunchAppResultType, { clean: true });
const closeAppOutput = defineCapabilityOutputSchema(desktopCloseAppResultType, { clean: true });
const permissionStatusOutput = defineCapabilityOutputSchema(desktopPermissionStatusType, { clean: true });
const permissionRequestOutput = defineCapabilityOutputSchema(desktopPermissionRequestResultType, { clean: true });
const noInput = defineCapabilityNoInputSchema();
const noOutput = defineCapabilityNoOutputSchema();

export const FOUNDATION_DESKTOP_CONTROL_CAPABILITIES = {
	ELEMENT_SNAPSHOT: defineCapability<DesktopElementSnapshotInput, DesktopElementSnapshot>({
		id: "cap.foundation.astravia.desktop-control.element-snapshot",
		kind: "query",
		layer: CAPABILITY_LAYERS.FOUNDATION,
		version: 1,
		input: elementSnapshotInput,
		output: elementSnapshotOutput,
	}),
	SCREEN_SNAPSHOT: defineCapability<DesktopScreenSnapshotInput, DesktopScreenSnapshot>({
		id: "cap.foundation.astravia.desktop-control.screen-snapshot",
		kind: "query",
		layer: CAPABILITY_LAYERS.FOUNDATION,
		version: 1,
		input: screenSnapshotInput,
		output: screenSnapshotOutput,
	}),
	ACT: defineCapability<DesktopActInput, DesktopActionResult>({
		id: "cap.foundation.astravia.desktop-control.act",
		kind: "command",
		layer: CAPABILITY_LAYERS.FOUNDATION,
		version: 1,
		input: actInput,
		output: actionResultOutput,
	}),
	LAUNCH_APP: defineCapability<DesktopLaunchAppInput, DesktopLaunchAppResult>({
		id: "cap.foundation.astravia.desktop-control.launch-app",
		kind: "command",
		layer: CAPABILITY_LAYERS.FOUNDATION,
		version: 1,
		input: launchAppInput,
		output: launchAppOutput,
	}),
	CLOSE_APP: defineCapability<DesktopCloseAppInput, DesktopCloseAppResult>({
		id: "cap.foundation.astravia.desktop-control.close-app",
		kind: "command",
		layer: CAPABILITY_LAYERS.FOUNDATION,
		version: 1,
		input: closeAppInput,
		output: closeAppOutput,
	}),
	PERMISSION_STATUS: defineCapability<undefined, DesktopPermissionStatus>({
		id: "cap.foundation.astravia.desktop-control.permission-status",
		kind: "query",
		layer: CAPABILITY_LAYERS.FOUNDATION,
		version: 1,
		input: noInput,
		output: permissionStatusOutput,
	}),
	OVERLAY: defineCapability<DesktopOverlayInput, undefined>({
		id: "cap.foundation.astravia.desktop-control.overlay",
		kind: "command",
		layer: CAPABILITY_LAYERS.FOUNDATION,
		version: 1,
		input: overlayInput,
		output: noOutput,
	}),
	PERMISSION_REQUEST: defineCapability<DesktopPermissionRequestInput, DesktopPermissionRequestResult>({
		id: "cap.foundation.astravia.desktop-control.permission-request",
		kind: "command",
		layer: CAPABILITY_LAYERS.FOUNDATION,
		version: 1,
		input: permissionRequestInput,
		output: permissionRequestOutput,
	}),
} as const;

export const FOUNDATION_DESKTOP_CONTROL_CAPABILITY_CATALOG = createCapabilityCatalog(
	Object.values(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES),
);
