// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SkillMarkdown } from "../src/studio/skill-markdown";

describe("SkillMarkdown (ADR-0137)", () => {
	afterEach(cleanup);

	it("renders headings, nested lists, code blocks, inline formatting and safe links", () => {
		const source = [
			"# Main title",
			"",
			"## Section title",
			"",
			"### Minor title",
			"",
			"- first item",
			"  - nested item",
			"- second item",
			"",
			"1. ordered one",
			"2. ordered two",
			"",
			"```ts",
			"const value = 1 < 2 && 3 > 1;",
			"```",
			"",
			"Use `inline code`, **bold text** and [docs](https://example.com/guide).",
			"",
			"Unsafe [link](javascript:alert(1)) stays text.",
		].join("\n");
		const { container } = render(<SkillMarkdown source={source} />);

		expect(container.querySelector(".otv-skills-markdown")).toBeTruthy();
		expect(container.querySelector("h3")?.textContent).toBe("Main title");
		expect(container.querySelector("h4")?.textContent).toBe("Section title");
		expect(container.querySelector("h5")?.textContent).toBe("Minor title");

		const lists = container.querySelectorAll("ul");
		expect(lists.length).toBeGreaterThanOrEqual(2);
		expect(lists[0]?.querySelectorAll(":scope > li")).toHaveLength(2);
		expect(lists[0]?.querySelector("li ul li")?.textContent).toBe("nested item");
		const ordered = container.querySelector("ol");
		expect(ordered?.querySelectorAll(":scope > li")).toHaveLength(2);
		expect(ordered?.textContent).toContain("ordered one");

		const pre = container.querySelector("pre");
		expect(pre?.querySelector("code")?.textContent).toBe("const value = 1 < 2 && 3 > 1;");
		expect(container.querySelector("p code")?.textContent).toBe("inline code");
		expect(container.querySelector("strong")?.textContent).toBe("bold text");

		const links = container.querySelectorAll("a");
		expect(links).toHaveLength(1);
		expect(links[0]?.getAttribute("href")).toBe("https://example.com/guide");
		expect(links[0]?.getAttribute("target")).toBe("_blank");
		expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");
		expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
		expect(container.textContent).toContain("javascript:alert(1)");
	});

	it("renders raw HTML as text instead of injecting elements", () => {
		const { container } = render(
			<SkillMarkdown source={"<script>alert('x')</script>\n\n<img src=x onerror=alert(1)>"} />,
		);
		expect(container.querySelector("script")).toBeNull();
		expect(container.querySelector("img")).toBeNull();
		expect(container.textContent).toContain("<script>alert('x')</script>");
		expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
	});
});
