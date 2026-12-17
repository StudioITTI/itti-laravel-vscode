import { callName, configValue, nodeTarget, PhpNode, phpFile, stringValue, walk } from "./php";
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
			// source order, so a rename moves the columns declared before it
			walk(php.ast, n => {
				// down() undoes up(): a rename back would undo it here too
				if (n.kind === "method" && n.name?.name === "down") return false;
				if (n.kind !== "call") return;
				const method = callName(n);
				const isSchema = n.what?.kind === "staticlookup" && String(n.what.what?.name ?? "").split("\\").pop() === "Schema";
				if ((isSchema && method === "rename") || method === "renameTable") {
					const from = stringValue(n.arguments?.[0]);
					const to = stringValue(n.arguments?.[1]);
					const moved = from !== undefined && to !== undefined ? out.get(from) : undefined;
					if (!moved) return;
					out.delete(from!);
					const into = out.get(to!) ?? new Map<string, Target[]>();
					for (const [name, targets] of moved) into.set(name, [...into.get(name) ?? [], ...targets]);
					out.set(to!, into);
					return;
				}
				if (!isSchema || (method !== "create" && method !== "table")) return;
				const table = tableName(project, n.arguments?.[0]);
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
				return true;
			});
		}
		return out;
	});
}

const baseName = (f: string) => f.split(/[\\/]/).pop()!;

/** `'t'`, or `config('key', 't')`: the configured string, else the default. */
function tableName(project: Project, arg: PhpNode | undefined): string | undefined {
	if (arg?.kind === "string") return arg.value;
	if (arg?.kind !== "call" || arg.what?.kind !== "name" || callName(arg) !== "config") return undefined;
	const key = stringValue(arg.arguments?.[0]);
	const configured = key !== undefined ? configValue(project, key)?.node : undefined;
	return stringValue(configured) ?? stringValue(arg.arguments?.[1]);
}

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
