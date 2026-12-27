import { describe, expect, it } from "vitest";
import { splitCommitSubject } from "../src/git/commitSubject";

describe("splitCommitSubject", () => {
	it.each([
		["fix(ui): keep the border", "fix(ui)", "ui", "keep the border"],
		["chore: 发布 0.6.64", "chore", "chore", "发布 0.6.64"],
		["feat(api)!: drop v1", "feat(api)!", "api", "drop v1"],
		["fix(a): b: c", "fix(a)", "a", "b: c"],
	])("splits %s", (subject, prefix, topic, title) => {
		expect(splitCommitSubject(subject)).toEqual({ prefix, topic, title });
	});

	it.each(["Merge branch 'dev'", "see http://example.com", "fix:", ""])("leaves %j alone", (subject) => {
		expect(splitCommitSubject(subject)).toEqual({ prefix: null, topic: null, title: subject });
	});
});
