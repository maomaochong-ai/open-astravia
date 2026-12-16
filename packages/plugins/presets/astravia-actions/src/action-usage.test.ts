import type { PluginAppActionRegistration, PluginContext } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import en from "../locales/en.json";
import zh from "../locales/zh.json";
import plugin from "./index";

async function activateAll(): Promise<PluginAppActionRegistration[]> {
	const registrations: PluginAppActionRegistration[] = [];
	const ctx = {
		appActions: {
			register: (registration: PluginAppActionRegistration) => {
				registrations.push(registration);
				return { dispose() {} };
			},
		},
	} as unknown as PluginContext;
	await plugin.activate(ctx);
	return registrations;
}

const CJK = /[一-鿿]/;

/** Every string the model reads, with its path; keywords stay bilingual on purpose. */
function modelFacingStrings(value: unknown, path: string, out: [string, string][] = []): [string, string][] {
	if (typeof value === "string") out.push([path, value]);
	else if (Array.isArray(value)) value.forEach((item, index) => modelFacingStrings(item, `${path}[${index}]`, out));
	else if (value && typeof value === "object") {
		for (const [key, item] of Object.entries(value)) modelFacingStrings(item, `${path}.${key}`, out);
	}
	return out;
}

describe("official Action usage", () => {
	it("publishes usage for every live registration without changing its public identity", async () => {
		const registrations = await activateAll();

		expect(registrations).toHaveLength(39);
		expect(new Set(registrations.map(({ publicId }) => publicId)).size).toBe(39);
		for (const registration of registrations) {
			expect(registration.publicId).toBe(registration.id);
			expect(registration.usage?.target, registration.id).toContain("Astravia Desktop");
			for (const field of ["useWhen", "avoidWhen", "alternatives"] as const) {
				expect(registration.usage?.[field].trim().length, `${registration.id}.${field}`).toBeGreaterThan(0);
			}
		}
		const usage = (id: string) => registrations.find((registration) => registration.id === id)?.usage;
		expect(usage("appearance.theme")?.avoidWhen).toContain("web page");
		expect(usage("projects.manage")?.avoidWhen).toContain("React");
		expect(usage("scheduler.task")?.avoidWhen).toContain("cron");
		expect(usage("skills.manage")?.alternatives).toContain("invoke_skill");
	});

	it("shows users catalog-keyed titles and summaries, and gives the model English only", async () => {
		const catalogs = { en, zh } as Record<string, Record<string, string>>;
		for (const registration of await activateAll()) {
			for (const field of ["title", "summary"] as const) {
				const key = `action.${registration.id}.${field}`;
				expect(registration[field]).toBe(`%${key}%`);
				for (const [locale, catalog] of Object.entries(catalogs)) {
					expect(catalog[key]?.trim(), `${locale}: ${key}`).toBeTruthy();
				}
			}
			const { title: _title, summary: _summary, keywords: _keywords, ...modelFacing } = registration;
			for (const [path, text] of modelFacingStrings(modelFacing, registration.id)) {
				expect(text, path).not.toMatch(CJK);
			}
		}
		expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
	});
});
