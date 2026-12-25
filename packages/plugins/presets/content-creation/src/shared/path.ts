export function joinContentPath(root: string, ...parts: string[]): string {
	const separator = root.includes("\\") && !root.includes("/") ? "\\" : "/";
	let result = root.replace(/[/\\]+$/, "");
	for (const part of parts) {
		const clean = part.replace(/^[/\\]+/, "").replace(/[/\\]+/g, separator);
		result = `${result}${separator}${clean}`;
	}
	return result;
}

export function isAbsoluteContentPath(target: string): boolean {
	return /^[a-zA-Z]:[\\/]/.test(target) || target.startsWith("/") || target.startsWith("\\\\");
}

export function resolveContentPath(root: string, target: string): string {
	return isAbsoluteContentPath(target) ? target : joinContentPath(root, target);
}
