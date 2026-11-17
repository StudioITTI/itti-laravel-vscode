import * as path from "node:path";
import { Project } from "./project";

/** Blade views under `resources/views`, by dotted name (SPEC §4.7). */
export function viewIndex(project: Project): Map<string, string> {
	return project.cached("views", () => {
		const dir = project.abs("resources/views");
		const out = new Map<string, string>();
		for (const file of project.files.list(dir, n => n.endsWith(".blade.php"))) {
			out.set(path.relative(dir, file).replace(/\.blade\.php$/, "").split(path.sep).join("."), file);
		}
		return out;
	});
}
