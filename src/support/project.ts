import * as fs from "node:fs";
import * as path from "node:path";

/** The Laravel project a file belongs to: the nearest ancestor directory holding `artisan` (SPEC §2). */
export function findRoot(file: string, exists: (p: string) => boolean = fs.existsSync): string | undefined {
	let dir = path.dirname(path.resolve(file));
	for (;;) {
		if (exists(path.join(dir, "artisan"))) return dir;
		const parent = path.dirname(dir);
		if (parent === dir) return undefined;
		dir = parent;
	}
}
