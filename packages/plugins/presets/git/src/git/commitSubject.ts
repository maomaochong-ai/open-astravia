/** A commit subject split at its conventional-commit prefix. */
export interface CommitSubject {
	/** `fix(ui): ` without the colon, or null when the subject has no such prefix. */
	prefix: string | null;
	/** What the commit is about in one word: its scope, else its type. */
	topic: string | null;
	/** The subject without the prefix. */
	title: string;
}

const PREFIX = /^([a-z]+)(?:\(([^()]+)\))?!?:\s*(\S.*)$/i;

/**
 * Split `fix(ui): keep the border` into its prefix and its title, so a list of
 * commits can lead with what each one did and set the topic aside.
 */
export function splitCommitSubject(subject: string): CommitSubject {
	const match = PREFIX.exec(subject);
	if (!match) return { prefix: null, topic: null, title: subject };
	const [, type = "", scope, title = ""] = match;
	return { prefix: subject.slice(0, subject.length - title.length).replace(/:\s*$/, ""), topic: scope ?? type, title };
}
