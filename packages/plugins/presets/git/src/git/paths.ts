/**
 * Split a repository-relative path into its dimmed parent directory and its
 * name.
 *
 * Git reports an untracked nested repository as a directory with a trailing
 * slash (`? .review-base/`), so the last segment has to be taken from the path
 * without that slash — reading it verbatim leaves the name empty and the row
 * with nothing but an icon. The slash stays on the returned name so a directory
 * does not read like a file.
 */
export function splitPath(path: string): { dir: string; name: string } {
	const trailing = path.endsWith("/");
	const body = trailing ? path.slice(0, -1) : path;
	const slash = body.lastIndexOf("/");
	const name = (slash < 0 ? body : body.slice(slash + 1)) + (trailing ? "/" : "");
	return { dir: slash < 0 ? "" : body.slice(0, slash + 1), name };
}

/** Name of the last segment; see {@link splitPath} for the trailing-slash case. */
export function basename(path: string): string {
	return splitPath(path).name;
}
