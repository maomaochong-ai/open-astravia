import { describe, expect, it } from "vitest";
import { FILE_ICON_PRESET_IDS, getFileIcon } from "./fileIcons";

describe("getFileIcon", () => {
	it.each([
		["package.json", "icon-[fluent-emoji-flat--package]"],
		["BUN.LOCK", "icon-[fluent-emoji-flat--locked]"],
		["vite.config.ts", "icon-[fluent-emoji-flat--high-voltage]"],
		["Button.test.tsx", "icon-[fluent-emoji-flat--test-tube]"],
		["global.d.ts", "icon-[fluent-emoji-flat--label]"],
		["Component.tsx", "icon-[fluent-emoji-flat--atom-symbol]"],
		["main.py", "icon-[fluent-emoji-flat--snake]"],
		["styles.css", "icon-[fluent-emoji-flat--artist-palette]"],
		["report.docx", "icon-[fluent-emoji-flat--page-facing-up]"],
		["budget.xlsx", "icon-[fluent-emoji-flat--bar-chart]"],
		["archive.tar.gz", "icon-[fluent-emoji-flat--card-file-box]"],
		[".env.local", "icon-[fluent-emoji-flat--key]"],
		["unknown.extension", "icon-[fluent-emoji-flat--page-facing-up]"],
	])("resolves %s by filename and suffix precedence", (name, expected) => {
		expect(getFileIcon(name, false)).toBe(expected);
	});

	it("uses closed and opened folder icons", () => {
		expect(getFileIcon("components", true, false)).toBe("icon-[fluent-emoji-flat--file-folder]");
		expect(getFileIcon("Components", true, true)).toBe("icon-[fluent-emoji-flat--open-file-folder]");
		expect(getFileIcon("misc", true, false)).toBe("icon-[fluent-emoji-flat--file-folder]");
		expect(getFileIcon("misc", true, true)).toBe("icon-[fluent-emoji-flat--open-file-folder]");
	});

	it("resolves every built-in preset to its own icon set", () => {
		expect(getFileIcon("index.ts", false, false, "tabler")).toBe("icon-[tabler--file-type-ts]");
		expect(getFileIcon("Component.tsx", false, false, "material")).toBe("icon-[material-icon-theme--react-ts]");
		expect(getFileIcon("main.py", false, false, "catppuccin")).toBe("icon-[catppuccin--python]");
		expect(getFileIcon("notes.txt", false, false, "flat-color")).toBe("icon-[flat-color-icons--document]");
		expect(getFileIcon("src", true, true, "material")).toBe("icon-[material-icon-theme--folder-base-open]");
		expect(getFileIcon("src", true, false, "solar-duotone")).toBe("icon-[solar--folder-bold-duotone]");
		const defaultIcon = getFileIcon("index.ts", false);
		for (const presetId of FILE_ICON_PRESET_IDS) {
			expect(getFileIcon("index.ts", false, false, presetId)).not.toBe(defaultIcon);
		}
		expect(getFileIcon("index.ts", false, false, "example:unknown")).toBe(defaultIcon);
	});
});
