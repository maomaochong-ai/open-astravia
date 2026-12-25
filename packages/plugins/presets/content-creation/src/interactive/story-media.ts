/**
 * Plugin media are data URLs, static imports or runtime preview URLs, so no buildAssetUrl rewrite is needed.
 */
export function storyMediaUrl(_projectId: string | undefined, path?: string, url?: string): string {
	return url || path || "";
}
