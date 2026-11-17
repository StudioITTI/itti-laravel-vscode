import { YAMLMap } from "yaml";
import { ClassInfo } from "./classes";
import { Variant } from "./lang";
import { fields, nestedFields, related, relation, relations, schemaFile } from "./models";
import { Project, Target } from "./project";
import { keyTarget, keyText } from "./yaml";

export type PathMode = "field" | "rel" | "relation";

/** What one segment turned out to be; `problem` is set only where the answer is certain (SPEC §6.2). */
export interface Step {
	targets: Target[];
	variants: () => Variant[];
	problem?: string;
}

export function walkPath(project: Project, model: ClassInfo | undefined, segments: string[], mode: PathMode): Step[] {
	const out: Step[] = [];
	let cls = model;
	let inRelations = mode !== "field";
	let json: { map: YAMLMap; file: string } | undefined;
	let lost = false;

	segments.forEach((segment, i) => {
		const current = cls;
		if (lost || !current) {
			out.push({ targets: [], variants: () => [] });
			return;
		}
		const isLast = i === segments.length - 1;
		if (inRelations) {
			const offerFields = mode === "rel" && i > 0;
			const variants = () => [...relationVariants(project, current, mode), ...offerFields ? fieldVariants(project, current) : []];
			const rel = !isLast || mode === "relation" ? relation(project, current, segment) : undefined;
			if (rel) {
				out.push({ targets: [rel.target], variants });
				cls = related(project, rel, current);
				return;
			}
			if (mode === "relation" || i === 0) {
				out.push({ targets: [], variants, problem: segment ? `Unknown relation '${segment}' on ${current.name}` : undefined });
				lost = true;
				return;
			}
			inRelations = false;
			const field = fields(project, current).get(segment);
			if (!field) {
				out.push({ targets: [], variants, problem: segment ? `Unknown field or relation '${segment}' on ${current.name}` : undefined });
				lost = true;
			}
			else {
				out.push({ targets: field.map(f => f.target), variants });
				json = nested(current, field.find(f => f.pair)?.pair);
			}
			return;
		}
		if (json || i > 0) {
			// a json path: only checked against declared nested fields, any json value may be pathed into
			const map = json;
			const pair = map?.map.items.find(p => keyText(p) === segment);
			out.push({
				targets: pair && map ? [keyTarget(map.file, pair)] : [],
				variants: () => map?.map.items.map(p => ({ label: keyText(p), kind: "field", detail: "json" } as Variant)) ?? [],
			});
			json = pair && map ? (nestedFields(pair) ? { map: nestedFields(pair)!, file: map.file } : undefined) : undefined;
			if (!pair) lost = true;
			return;
		}
		const field = fields(project, current).get(segment);
		out.push({
			targets: field?.map(f => f.target) ?? [],
			variants: () => fieldVariants(project, current),
			problem: !field && segment ? `Unknown field '${segment}' on ${current.name}` : undefined,
		});
		json = nested(current, field?.find(f => f.pair)?.pair);
		if (!field) lost = true;
	});
	return out;
}

function nested(cls: ClassInfo, pair: Parameters<typeof nestedFields>[0]): { map: YAMLMap; file: string } | undefined {
	const map = nestedFields(pair);
	return map ? { map, file: schemaFile(cls) } : undefined;
}

function relationVariants(project: Project, cls: ClassInfo, mode: PathMode): Variant[] {
	return relations(project, cls).map(m => ({
		label: m.name,
		kind: "relation",
		detail: related(project, m, cls)?.name ?? "relation",
		continues: mode !== "relation",
	}));
}

function fieldVariants(project: Project, cls: ClassInfo): Variant[] {
	return [...fields(project, cls)].map(([label, sources]) => ({
		label,
		kind: "field",
		detail: [...new Set(sources.map(s => s.kind))].join(", "),
	}));
}
