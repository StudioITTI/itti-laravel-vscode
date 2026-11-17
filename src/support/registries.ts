import { callName, configValue, entry, PhpNode, phpFile, returnedArray, stringValue } from "./php";
import { Project } from "./project";

/** SPEC §4.10: where a permission scope is listed and translated. */
export interface PermissionSet {
	mapFile?: string;
	langPrefix: string[];
}

const BASES: Record<string, string> = { base_path: "", database_path: "database/", config_path: "config/", storage_path: "storage/" };

export function permissionSet(project: Project, scope: string | undefined): PermissionSet {
	const output = configValue(project, "permissions.output")?.node;
	if (output?.kind !== "array") return { mapFile: project.abs("database/permissions.php"), langPrefix: ["admin", "permissions"] };
	const resolved = scope ?? stringValue(configValue(project, "permissions.default_scope")?.node);
	if (!resolved) return { langPrefix: ["admin", "permissions"] };
	const relative = projectPath(entry(output, resolved)?.value);
	return { mapFile: relative !== undefined ? project.abs(relative) : undefined, langPrefix: ["admin", "permissions", resolved] };
}

/** `database_path('x')` / `base_path('x')` / `'x'` as a path relative to the project root. */
function projectPath(e: PhpNode | undefined): string | undefined {
	if (e?.kind === "string") return e.value;
	const base = BASES[callName(e ?? { kind: "" }) ?? ""];
	const arg = stringValue(e?.arguments?.[0]);
	return base !== undefined && arg !== undefined ? base + arg.replace(/^\//, "") : undefined;
}

/** The permission map's array, when the file exists. */
export function permissionMap(project: Project, set: PermissionSet): { file: string; array: PhpNode } | undefined {
	const php = set.mapFile ? phpFile(project, set.mapFile) : undefined;
	const array = php && returnedArray(php.ast);
	return php && array ? { file: php.file, array } : undefined;
}

/** SPEC §4.11. */
export function mailTemplates(project: Project): { file: string; array: PhpNode } | undefined {
	const php = phpFile(project, project.abs("config/mail-templates.php"));
	const array = php && returnedArray(php.ast);
	return php && array ? { file: php.file, array } : undefined;
}

export function mailPlaceholders(project: Project, code: string): { file: string; array: PhpNode } | undefined {
	const templates = mailTemplates(project);
	const template = templates && entry(templates.array, code)?.value;
	const placeholders = template?.kind === "array" ? entry(template, "placeholders")?.value : undefined;
	return templates && placeholders?.kind === "array" ? { file: templates.file, array: placeholders } : undefined;
}
