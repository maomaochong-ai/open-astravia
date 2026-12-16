// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SettingsContent } from "./SettingsContent";

afterEach(cleanup);

describe("SettingsContent", () => {
	it("uses a top gradient overlay instead of mask-image on the scroll container and avoids re-rendering children on scroll", () => {
		let childRenders = 0;
		function SpyChild() {
			childRenders += 1;
			return <div>Content</div>;
		}

		const { container } = render(
			<SettingsContent>
				<SpyChild />
			</SettingsContent>,
		);

		const scroller = container.querySelector<HTMLElement>(".settings-scroll-surface");
		const topFade = container.querySelector<HTMLElement>("[data-settings-top-fade]");
		expect(scroller).not.toBeNull();
		expect(topFade).not.toBeNull();
		expect(topFade?.dataset.scrolled).toBe("false");
		expect(scroller?.style.maskImage).toBe("");
		expect(childRenders).toBe(1);

		Object.defineProperty(scroller, "scrollTop", { configurable: true, writable: true, value: 120 });
		fireEvent.scroll(scroller as HTMLElement);

		expect(topFade?.dataset.scrolled).toBe("true");
		expect(scroller?.style.maskImage).toBeFalsy();
		expect(scroller?.style.getPropertyValue("-webkit-mask-image")).toBeFalsy();
		expect(childRenders).toBe(1);

		(scroller as unknown as { scrollTop: number }).scrollTop = 0;
		fireEvent.scroll(scroller as HTMLElement);
		expect(topFade?.dataset.scrolled).toBe("false");
		expect(childRenders).toBe(1);
	});

	it("omits the top fade overlay when fill is true", () => {
		const { container } = render(
			<SettingsContent fill>
				<div>Full page</div>
			</SettingsContent>,
		);

		expect(container.querySelector("[data-settings-top-fade]")).toBeNull();
		expect(container.querySelector(".overflow-hidden")).not.toBeNull();
	});
});
