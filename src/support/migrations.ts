import { nodeTarget, PhpNode, phpFile, stringValue, walk } from "./php";
import { Project, Target } from "./project";

const NAMED_COLUMN = new Set([
	"bigIncrements", "bigInteger", "binary", "boolean", "char", "dateTimeTz", "dateTime", "date",
	"decimal", "double", "enum", "float", "foreignId", "foreignUlid", "foreignUuid", "geography",
	"geometry", "increments", "integer", "ipAddress", "json", "jsonb", "longText", "macAddress",
	"mediumIncrements", "mediumInteger", "mediumText", "set", "smallIncrements", "smallInteger",
	"string", "text", "timeTz", "time", "timestampTz", "timestamp", "tinyIncrements", "tinyInteger",
	"tinyText", "unsignedBigInteger", "unsignedInteger", "unsignedMediumInteger",
	"unsignedSmallInteger", "unsignedTinyInteger", "ulid", "uuid", "year", "vector",
]);
const MORPHS = new Set(["morphs", "nullableMorphs", "uuidMorphs", "nullableUuidMorphs", "ulidMorphs", "nullableUlidMorphs"]);

type Tables = Map<string, Map<string, Target[]>>;

/** table → column → declaring places, from `database/migrations/**` in file-name order (SPEC §4.4). */
function tables(project: Project): Tables {
	return project.cached("migrations", () => {
		const out: Tables = new Map();
		const files = project.files.list(project.abs("database/migrations"), n => n.endsWith(".php"))
			.sort((a, b) => baseName(a).localeCompare(baseName(b)));
		for (const file of files) {
			const php = phpFile(project, file);
			if (!php) continue;
			walk(php.ast, n => {
				if (n.kind !== "call" || n.what?.kind !== "staticlookup") return;
				const cls: string = n.what.what?.name ?? "";
				const method = n.what.offset?.name;
				if (cls.split("\\").pop() !== "Schema" || (method !== "create" && method !== "table")) return;
				const table = stringValue(n.arguments?.[0]);
				const fn = n.arguments?.[1];
				const blueprint = fn?.arguments?.[0]?.name?.name ?? fn?.arguments?.[0]?.name;
				if (!table || !fn || (fn.kind !== "closure" && fn.kind !== "arrowfunc") || typeof blueprint !== "string") return;
				const columns = out.get(table) ?? new Map<string, Target[]>();
				out.set(table, columns);
				walk(fn, c => {
					if (c.kind !== "call" || c.what?.kind !== "propertylookup" || c.what.what?.kind !== "variable" || c.what.what.name !== blueprint) return;
					for (const [name, node] of columnsOf(c)) {
						columns.set(name, [...columns.get(name) ?? [], nodeTarget(file, node)]);
					}
				});
			});
		}
		return out;
	});
}

const baseName = (f: string) => f.split(/[\\/]/).pop()!;

function columnsOf(call: PhpNode): [string, PhpNode][] {
	const name = call.what.offset?.name;
	const first = call.arguments?.[0];
	const firstName = stringValue(first);
	if (NAMED_COLUMN.has(name)) return firstName !== undefined ? [[firstName, first]] : [];
	switch (name) {
		case "id": return [[firstName ?? "id", firstName !== undefined ? first : call]];
		case "renameColumn": {
			const to = call.arguments?.[1];
			return stringValue(to) !== undefined ? [[stringValue(to)!, to]] : [];
		}
		case "timestamps": case "timestampsTz": case "nullableTimestamps": return [["created_at", call], ["updated_at", call]];
		case "softDeletes": case "softDeletesTz": return [[firstName ?? "deleted_at", firstName !== undefined ? first : call]];
		case "rememberToken": return [["remember_token", call]];
		// this project's Blueprint macro (AppServiceProvider)
		case "userstamps": return [["created_by", call], ["updated_by", call]];
	}
	if (MORPHS.has(name) && firstName !== undefined) return [[`${firstName}_id`, first], [`${firstName}_type`, first]];
	return [];
}

export function columns(project: Project, table: string): Map<string, Target[]> {
	return tables(project).get(table) ?? new Map();
}

export function hasTable(project: Project, table: string): boolean {
	return tables(project).has(table);
}
