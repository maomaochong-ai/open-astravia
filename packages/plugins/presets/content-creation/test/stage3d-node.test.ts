import { describe, expect, it } from "vitest";
import { applyContentProjectCommands } from "../src/project/commands";
import { hydrateContentProject } from "../src/project/hydrate-project";
import { serializeContentProject } from "../src/project/serialize-project";
import { isContentProjectFile } from "../src/project/document-schema";
import { createContentProject } from "../src/project/types";
import { createContentSelectionPromptAttachment } from "../src/plugin/selection-prompt-context";

describe("stage3d node persistence", () => {
	it("round-trips stage3d stage data and snapshot", () => {
		const project = createContentProject("C:/project");
		const next = applyContentProjectCommands(project, [
			{
				type: "node.add",
				node: {
					id: "stage",
					kind: "stage3d",
					name: "3D 场景",
					position: { x: 0, y: 0 },
					data: {
						prompt: "雨夜天台",
						stage3d: {
							presetId: "neon-street",
							lightMood: "neon",
							keyLightAngle: 42,
							ambientIntensity: 1,
							showGrid: true,
							showThirds: false,
							activeCameraId: "cam-1",
							actors: [{ id: "a1", name: "角色 A", x: 40, y: 40, yaw: 0, scale: 1, color: "#fff", pose: "standing", visible: true }],
							props: [],
							cameras: [{ id: "cam-1", label: "Cam 1", x: 50, y: 80, height: 1.6, yaw: 0, focal: 35, aspect: "16:9" }],
							snapshotUrl: "data:image/png;base64,AAAA",
						},
					},
				},
			},
			{
				type: "node.add",
				node: { id: "editor", kind: "editor", name: "视频剪辑器", position: { x: 400, y: 0 } },
			},
		]);

		const document = serializeContentProject(next);
		expect(isContentProjectFile(document)).toBe(true);
		const hydrated = hydrateContentProject(document, "C:/project", {
			schemaVersion: 1,
			projectId: next.projectId,
			updatedAt: next.updatedAt,
			jobs: [],
			nodeStatuses: {},
		});
		const stageNode = hydrated.graph.nodes.find((node) => node.id === "stage");
		expect(stageNode?.kind).toBe("stage3d");
		expect(stageNode?.data.stage3d?.presetId).toBe("neon-street");
		expect(stageNode?.data.stage3d?.snapshotUrl).toBe("data:image/png;base64,AAAA");
		expect(hydrated.graph.nodes.find((node) => node.id === "editor")?.kind).toBe("editor");
	});

	it("keeps large snapshot data out of the selection prompt context", () => {
		const project = createContentProject("C:/project");
		const next = applyContentProjectCommands(project, [
			{
				type: "node.add",
				node: {
					id: "stage",
					kind: "stage3d",
					name: "3D 场景",
					position: { x: 0, y: 0 },
					data: {
						prompt: "雨夜天台",
						stage3d: {
							presetId: "neon-street",
							actors: [],
							props: [],
							cameras: [],
							snapshotUrl: `data:image/jpeg;base64,${"A".repeat(400000)}`,
						},
					},
				},
			},
		]);
		const attachment = createContentSelectionPromptAttachment(next, ["stage"], "3D 场景", ["3D 场景"]);
		expect(attachment).not.toBeNull();
		const serialized = JSON.stringify(attachment?.context?.payload);
		expect(serialized.length).toBeLessThan(10000);
		expect(serialized).not.toContain("snapshotUrl");
	});
});
