import type { PluginDownloadsApi, PluginSpeechApi } from "@astravia-org/plugin-sdk";
import { afterEach, describe, expect, it } from "vitest";
import {
	FarsightActivityStore,
	getFarsightActivityStore,
	releaseFarsightActivityStore,
	setFarsightActivityStore,
} from "../src/activity-store";
import type { FarsightCompanion } from "../src/companion";
import {
	getHostDownloads,
	releaseHostDownloadsHost,
	setHostDownloadsHost,
} from "../src/model-downloads";
import {
	createFarsightRepository,
	getFarsightRepository,
	releaseFarsightRepository,
	setFarsightRepository,
} from "../src/repository";
import { getFarsightRuntime, releaseFarsightRuntime, setFarsightRuntime } from "../src/runtime";
import { getHostSpeechInput, releaseHostSpeechInput, setHostSpeechInput } from "../src/speech";

const storage = {
	list: async () => [],
	readFile: async () => null,
	writeFile: async () => undefined,
};

afterEach(() => {
	setFarsightRuntime(null);
	setFarsightActivityStore(null);
	setFarsightRepository(null);
	setHostSpeechInput(null);
	setHostDownloadsHost(null);
});

describe("Farsight activation cleanup ownership", () => {
	it("keeps the new runtime, store and repository when the old activation cleans up late", () => {
		const oldRuntime = { companion: {} as FarsightCompanion, store: new FarsightActivityStore() };
		const newRuntime = { companion: {} as FarsightCompanion, store: new FarsightActivityStore() };
		const oldStore = new FarsightActivityStore();
		const newStore = new FarsightActivityStore();
		const oldRepository = createFarsightRepository(storage as never);
		const newRepository = createFarsightRepository(storage as never);

		setFarsightRuntime(oldRuntime);
		setFarsightActivityStore(oldStore);
		setFarsightRepository(oldRepository);
		setFarsightRuntime(newRuntime);
		setFarsightActivityStore(newStore);
		setFarsightRepository(newRepository);

		releaseFarsightRuntime(oldRuntime);
		releaseFarsightActivityStore(oldStore);
		releaseFarsightRepository(oldRepository);

		expect(getFarsightRuntime()).toBe(newRuntime);
		expect(getFarsightActivityStore()).toBe(newStore);
		expect(getFarsightRepository()).toBe(newRepository);

		releaseFarsightRuntime(newRuntime);
		releaseFarsightActivityStore(newStore);
		releaseFarsightRepository(newRepository);
		expect(getFarsightRuntime()).toBeNull();
		expect(getFarsightActivityStore()).toBeNull();
		expect(getFarsightRepository()).toBeNull();
	});

	it("keeps the new host speech and downloads bridges when the old activation cleans up late", () => {
		const oldSpeech = { getStatus: async () => ({ supported: true, phase: "ready" }) } as unknown as PluginSpeechApi;
		const newSpeech = { getStatus: async () => ({ supported: true, phase: "ready" }) } as unknown as PluginSpeechApi;
		const oldDownloads = { list: async () => [] } as unknown as PluginDownloadsApi;
		const newDownloads = { list: async () => [] } as unknown as PluginDownloadsApi;

		setHostSpeechInput(oldSpeech);
		setHostDownloadsHost(oldDownloads);
		setHostSpeechInput(newSpeech);
		setHostDownloadsHost(newDownloads);

		releaseHostSpeechInput(oldSpeech);
		releaseHostDownloadsHost(oldDownloads);

		expect(getHostSpeechInput()).not.toBeNull();
		expect(getHostDownloads()).not.toBeNull();

		releaseHostSpeechInput(newSpeech);
		releaseHostDownloadsHost(newDownloads);
		expect(getHostSpeechInput()).toBeNull();
		expect(getHostDownloads()).toBeNull();
	});
});
