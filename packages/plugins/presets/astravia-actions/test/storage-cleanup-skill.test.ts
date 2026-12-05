import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const read = (path: string) => readFile(resolve(root, path), "utf8");

describe("storage cleanup skill", () => {
	it("is contributed under the name the settings entry references", async () => {
		const manifest = JSON.parse(await read("plugin.json"));
		expect(manifest.permissions).toContain("agent.skills.control");
		const skill = await read(`${manifest.agent.skillPaths[0]}/SKILL.md`);
		const name = /^name: (.+)$/m.exec(skill)?.[1];
		expect(name).toBe("astravia-storage-cleanup");
		for (const locale of ["zh", "en"]) {
			const settings = JSON.parse(
				await read(`../../../../apps/desktop/src/shared/i18n/locales/${locale}/settings.json`),
			);
			expect(settings.storage.assistMessage).toContain(`@skill:${name} `);
		}
	});
});
