/** Contents of the `latest.json` the Release workflow attaches to every GitHub release. */
export interface Release {
	version: string;
	/** Download url of the release's .vsix */
	vsix: string;
}

export function parseRelease(json: unknown): Release {
	const { version, vsix } = (json ?? {}) as Partial<Release>;
	if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error("latest.json has no valid version");
	if (typeof vsix !== "string" || !URL.canParse(vsix)) throw new Error("latest.json has no valid vsix url");
	return { version, vsix };
}

/** Whether `a` is a later version than `b`, both `major.minor.patch`. */
export function isNewer(a: string, b: string): boolean {
	const [left, right] = [a, b].map(version => version.split(".").map(Number));
	const at = left.findIndex((part, i) => part !== right[i]);
	return at >= 0 && left[at] > right[at];
}
