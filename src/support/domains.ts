import * as path from "node:path";
import { ClassInfo, classIndex, findClass, nameOf } from "./classes";
import { schemaFile } from "./models";
import { resolveName, stringValue, walk } from "./php";
import { Project, Target } from "./project";
import { Resource, routeIndex } from "./routes";

const BASE_CONTROLLER = "app\\http\\controllers\\baseinertiacrudcontroller";
const PAGE = /^[A-Z][A-Za-z0-9_]*\/[A-Za-z0-9_/]+$/;
export const SCHEMA_FILES = ["ModelSchema.yaml", "ListSchema.yaml", "EditSchema.yaml"];

/** SPEC §4.9: a class whose ancestor chain includes the base CRUD controller. */
export function isController(project: Project, cls: ClassInfo): boolean {
	const seen = new Set<ClassInfo>();
	for (let ext = cls.extends; ext; ) {
		if (ext.toLowerCase() === BASE_CONTROLLER) return true;
		const parent = findClass(project, ext);
		if (!parent || seen.has(parent)) return false;
		seen.add(parent);
		ext = parent.extends;
	}
	return false;
}

export function controllers(project: Project): ClassInfo[] {
	return project.cached("controllers", () => [...classIndex(project).values()].filter(c => c.kind === "class" && isController(project, c)));
}

/** The declared type of the constructor's first parameter. */
export function modelOf(project: Project, controller: ClassInfo): ClassInfo | undefined {
	const ctor = controller.methods.find(m => m.name === "__construct");
	const type = ctor?.node.arguments?.[0]?.type;
	return type?.kind === "name" ? findClass(project, resolveName(nameOf(type), controller.ctx)) : undefined;
}

export function controllersOf(project: Project, model: ClassInfo): ClassInfo[] {
	return controllers(project).filter(c => modelOf(project, c) === model);
}

/** The `resources/js/Pages/<x>.vue` files a controller's string literals name. */
export function pagesOf(project: Project, controller: ClassInfo): string[] {
	return project.cached(`pages:${controller.fqn}`, () => {
		const out = new Set<string>();
		walk(controller.node, n => {
			const value = stringValue(n);
			if (value && PAGE.test(value)) {
				const file = project.abs(`resources/js/Pages/${value}.vue`);
				if (project.files.exists(file)) out.add(path.normalize(file));
			}
		});
		return [...out];
	});
}

export function pagesOfModel(project: Project, model: ClassInfo): string[] {
	return [...new Set(controllersOf(project, model).flatMap(c => pagesOf(project, c)))];
}

export function schemaFilesOf(project: Project, model: ClassInfo): string[] {
	return SCHEMA_FILES.map(f => schemaFile(model, f)).filter(f => project.files.exists(f));
}

/** The controller an `itti_resource_route('x', Ctrl::class)` names. */
export function controllerOfResource(project: Project, resource: Resource): ClassInfo | undefined {
	const arg = resource.call.arguments?.[1];
	if (arg?.kind !== "staticlookup" || arg.offset?.name !== "class" || arg.what?.kind !== "name") return undefined;
	return findClass(project, resolveName(nameOf(arg.what), resource.file.ctx));
}

export function routeOf(project: Project, controller: ClassInfo): Target | undefined {
	for (const resource of routeIndex(project).resources.values()) {
		if (controllerOfResource(project, resource) === controller) return resource.target;
	}
	return undefined;
}

const fileTarget = (file: string): Target => ({ file, start: 0, end: 0 });

/** Everything belonging to a model's domain, model first (SPEC §7). */
export function domainOf(project: Project, model: ClassInfo): Target[] {
	const ctrls = controllersOf(project, model);
	return [
		model.target,
		...schemaFilesOf(project, model).map(fileTarget),
		...ctrls.map(c => c.target),
		...ctrls.flatMap(c => pagesOf(project, c)).map(fileTarget),
		...ctrls.flatMap(c => routeOf(project, c) ?? []),
	];
}
