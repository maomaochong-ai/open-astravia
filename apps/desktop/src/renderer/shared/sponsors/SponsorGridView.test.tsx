// @vitest-environment jsdom
import { SponsorGridView } from "@astravia-org/theme-ui/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

afterEach(cleanup);

it("多家广告位共用一个标识，各自打开自己的链接", () => {
	const opened: string[] = [];
	const sponsor = (id: string) => ({
		id,
		name: id,
		tagline: `${id} 介绍`,
		icon: "data:image/png;base64,AA==",
		badge: "广告位",
		onOpen: () => void opened.push(id),
	});
	render(<SponsorGridView sponsors={[sponsor("acme"), sponsor("other")]} />);
	expect(screen.getAllByText("广告位")).toHaveLength(1);
	fireEvent.click(screen.getByRole("button", { name: /other/ }));
	expect(opened).toEqual(["other"]);
});
