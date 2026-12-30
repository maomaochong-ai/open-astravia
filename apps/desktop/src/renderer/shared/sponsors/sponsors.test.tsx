// @vitest-environment jsdom
import type { SponsorInfo } from "@preload/api.js";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "../components/ui/Toaster";
import { toastsAtom } from "../store/toast-atoms";
import { SponsorWelcomeToast } from "./SponsorWelcomeToast";

const language = vi.hoisted(() => ({ current: "zh" }));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { language: language.current } }),
}));

const ACME: SponsorInfo = {
	id: "acme",
	name: "Acme",
	tagline: { zh: "一句话", en: "One line" },
	icon: "data:image/png;base64,AA==",
	placements: {
		welcome: { url: "https://acme.test/?from=welcome" },
		"provider-card": { url: "https://acme.test/?from=card" },
	},
	configured: false,
};
let sponsors: SponsorInfo[];
let notifyChanged: () => void;
let opened: string[];

beforeEach(() => {
	sponsors = [ACME];
	language.current = "zh";
	opened = [];
	localStorage.clear();
	sessionStorage.clear();
	getDefaultStore().set(toastsAtom, []);
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			sponsors: {
				list: async () => sponsors,
				onChanged: (handler: () => void) => {
					notifyChanged = handler;
					return () => {};
				},
			},
			shell: { openExternal: async (url: string) => void opened.push(url) },
		},
	});
});
afterEach(cleanup);

const Page = ({ open = true }: { open?: boolean }) => (
	<>
		{open && <SponsorWelcomeToast />}
		<Toaster />
	</>
);
/** 收起有退场动效，以提示列表为准。 */
const shown = () => getDefaultStore().get(toastsAtom).map((toast) => toast.message);
/** 并列展示时列出的赞助商。 */
const names = () =>
	getDefaultStore()
		.get(toastsAtom)
		.flatMap((toast) => toast.links?.map((link) => link.title) ?? []);
const another = (id: string): SponsorInfo => ({ ...ACME, id, name: id, tagline: { zh: `${id} 介绍`, en: id } });

describe("SponsorWelcomeToast", () => {
	it("关闭后不再出现，之后新增的赞助商单独介绍一次", async () => {
		render(<Page />);
		await userEvent.click(await screen.findByRole("button", { name: "actions.close" }));
		expect(shown()).toEqual([]);
		expect(opened).toEqual([]);
		cleanup();

		sessionStorage.clear();
		sponsors = [ACME, another("other")];
		render(<Page />);
		expect(await screen.findByText("other 介绍")).toBeTruthy();
		expect(shown()).toEqual(["other 介绍"]);
	});

	it("多家并列在一条提示里，点开一家不收起，关掉后都算看过", async () => {
		sponsors = [ACME, another("other")];
		render(<Page />);
		await userEvent.click(await screen.findByRole("button", { name: /Acme/ }));
		expect(opened).toEqual(["https://acme.test/?from=welcome"]);
		expect(names().sort()).toEqual(["Acme", "other"]);

		await userEvent.click(screen.getByRole("button", { name: "actions.close" }));
		expect(shown()).toEqual([]);
		cleanup();
		sessionStorage.clear();
		render(<Page />);
		await act(async () => {});
		expect(shown()).toEqual([]);
	});

	it("一次最多三家，其余等下次启动，不会关掉一条又弹一条", async () => {
		const ids = ["s1", "s2", "s3", "s4", "s5"];
		sponsors = ids.map(another);
		render(<Page />);
		await waitFor(() => expect(names()).toHaveLength(3));
		const firstLaunch = names();
		await userEvent.click(screen.getByRole("button", { name: "actions.close" }));
		expect(shown()).toEqual([]);
		cleanup();

		sessionStorage.clear();
		render(<Page />);
		await waitFor(() => expect(names()).toHaveLength(2));
		expect([...firstLaunch, ...names()].sort()).toEqual(ids);
	});

	it("点开详情也算看过", async () => {
		render(<Page />);
		await userEvent.click(await screen.findByRole("button", { name: "sponsor.learnMore" }));
		expect(opened).toEqual(["https://acme.test/?from=welcome"]);
		expect(shown()).not.toContain("一句话");
	});

	it("已经配置过的用户看不到", async () => {
		sponsors = [{ ...ACME, configured: true }];
		render(<Page />);
		await act(async () => {});
		expect(shown()).not.toContain("一句话");
	});

	it("标明赞助，文案跟随界面语言", async () => {
		language.current = "en";
		render(<Page />);
		expect(await screen.findByText("One line")).toBeTruthy();
		expect(screen.getByText("Acme · sponsor.badge")).toBeTruthy();
	});

	it("这个位置配了专用文案就用它，不用默认介绍", async () => {
		const text = { zh: "新用户首月五折", en: "Half price" };
		sponsors = [{ ...ACME, placements: { welcome: { url: "https://acme.test", text } } }];
		render(<Page />);
		await waitFor(() => expect(shown()).toEqual(["新用户首月五折"]));
	});

	it("没有配置这个展示位时不出现，远程下线后立即消失", async () => {
		const { welcome: _welcome, ...placements } = ACME.placements;
		sponsors = [{ ...ACME, placements }];
		render(<Page />);
		await act(async () => {});
		expect(shown()).toEqual([]);

		sponsors = [ACME];
		await act(async () => notifyChanged());
		expect(screen.getByText("一句话")).toBeTruthy();
		sponsors = [];
		await act(async () => notifyChanged());
		expect(shown()).toEqual([]);
	});

	it("离开页面时收起但不算看过，回来还会出现", async () => {
		const { rerender } = render(<Page />);
		expect(await screen.findByText("一句话")).toBeTruthy();
		rerender(<Page open={false} />);
		expect(shown()).toEqual([]);
		rerender(<Page />);
		await waitFor(() => expect(shown()).toEqual(["一句话"]));
	});
});
