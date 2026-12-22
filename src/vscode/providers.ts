import * as path from "node:path";
import * as vscode from "vscode";
import { Host, hostsIn } from "../features/hosts";
import { completionAt, refAt } from "../features/lookup";
import { otherLocales } from "../features/usages";
import { VariantKind } from "../support/lang";
import { DiskFiles, findRoot, norm, Project, Target } from "../support/project";

const EXTENSIONS = new Set([".yaml", ".yml", ".php", ".js", ".ts", ".mjs", ".vue", ".json"]);
export const SELECTOR: vscode.DocumentSelector = { scheme: "file", pattern: "**/*.{yaml,yml,php,js,ts,mjs,vue,json}" };

/** The Laravel projects of the open files, sharing one view of the disk with unsaved edits laid over it. */
export class Projects {
	readonly files = new DiskFiles();
	private projects = new Map<string, Project>();
	private hostCache = new WeakMap<vscode.TextDocument, { version: number; hosts: Host[] }>();

	of(document: vscode.TextDocument): Project | undefined {
		if (document.uri.scheme !== "file" || !EXTENSIONS.has(path.extname(document.fileName).toLowerCase())) return undefined;
		const root = findRoot(document.fileName, f => this.files.exists(f));
		if (!root) return undefined;
		let project = this.projects.get(norm(root));
		if (!project) {
			project = new Project(root, this.files);
			this.projects.set(norm(root), project);
		}
		return project;
	}

	hosts(document: vscode.TextDocument): Host[] {
		const project = this.of(document);
		if (!project) return [];
		const cached = this.hostCache.get(document);
		if (cached?.version === document.version) return cached.hosts;
		const hosts = hostsIn(project, document.fileName, document.getText());
		this.hostCache.set(document, { version: document.version, hosts });
		return hosts;
	}

	/** An edit or a file change: PHP and ModelSchema feed the indexes, so they invalidate them. */
	changed(file: string, text: string | undefined): void {
		if (text === undefined) this.files.overlay.delete(norm(file));
		else this.files.overlay.set(norm(file), text);
		if (/\.(php|json|vue)$/i.test(file) || path.basename(file) === "ModelSchema.yaml") this.invalidate();
	}

	invalidate(): void {
		for (const p of this.projects.values()) p.invalidate();
		this.hostCache = new WeakMap();
	}

	location(target: Target): { uri: vscode.Uri; range: vscode.Range } | undefined {
		const text = this.files.read(target.file);
		if (text === undefined) return undefined;
		return { uri: vscode.Uri.file(target.file), range: new vscode.Range(positionAt(text, target.start), positionAt(text, target.end)) };
	}
}

function positionAt(text: string, offset: number): vscode.Position {
	let line = 0;
	let lineStart = 0;
	for (let i = 0; i < offset && i < text.length; i++) {
		if (text.charCodeAt(i) === 10) {
			line++;
			lineStart = i + 1;
		}
	}
	return new vscode.Position(line, offset - lineStart);
}

export class Definitions implements vscode.DefinitionProvider {
	constructor(private projects: Projects) {}

	provideDefinition(document: vscode.TextDocument, position: vscode.Position): vscode.LocationLink[] | undefined {
		const project = this.projects.of(document);
		if (!project) return undefined;
		const offset = document.offsetAt(position);
		const ref = refAt(this.projects.hosts(document), offset);
		const found = ref ? { start: ref.start, end: ref.end, targets: ref.targets() } : otherLocales(project, document.fileName, document.getText(), offset);
		if (!found) return undefined;
		const origin = new vscode.Range(document.positionAt(found.start), document.positionAt(found.end));
		return found.targets.flatMap(t => {
			const loc = this.projects.location(t);
			return loc ? [{ originSelectionRange: origin, targetUri: loc.uri, targetRange: loc.range, targetSelectionRange: loc.range }] : [];
		});
	}
}

const ITEM_KINDS: Record<VariantKind, vscode.CompletionItemKind> = {
	group: vscode.CompletionItemKind.Module,
	branch: vscode.CompletionItemKind.Folder,
	leaf: vscode.CompletionItemKind.Value,
	relation: vscode.CompletionItemKind.Method,
	field: vscode.CompletionItemKind.Field,
	icon: vscode.CompletionItemKind.Color,
	reference: vscode.CompletionItemKind.Reference,
	file: vscode.CompletionItemKind.File,
	slot: vscode.CompletionItemKind.Snippet,
	value: vscode.CompletionItemKind.EnumMember,
};

export class Completions implements vscode.CompletionItemProvider {
	private document?: vscode.TextDocument;

	constructor(private projects: Projects, private iconPreview: (document: vscode.TextDocument, icon: string) => vscode.MarkdownString | undefined) {}

	provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
		const project = this.projects.of(document);
		if (!project) return undefined;
		const found = completionAt(project, document.fileName, document.getText(), document.offsetAt(position));
		if (!found) return undefined;
		this.document = document;
		const range = new vscode.Range(document.positionAt(found.start), document.positionAt(found.end));
		return found.variants.map(v => {
			const item = new vscode.CompletionItem({ label: v.label, description: v.detail }, ITEM_KINDS[v.kind]);
			item.range = range;
			if (v.continues) {
				item.insertText = `${v.label}.`;
				item.command = { title: "", command: "editor.action.triggerSuggest" };
			}
			return item;
		});
	}

	/** An icon's picture, drawn only for the item being looked at. */
	resolveCompletionItem(item: vscode.CompletionItem): vscode.CompletionItem {
		const label = typeof item.label === "string" ? item.label : item.label.label;
		if (item.kind === vscode.CompletionItemKind.Color && this.document) item.documentation = this.iconPreview(this.document, label);
		return item;
	}
}

export class Diagnostics implements vscode.Disposable {
	private collection = vscode.languages.createDiagnosticCollection("itti-laravel");
	private timers = new Map<string, NodeJS.Timeout>();

	constructor(private projects: Projects) {}

	/** Debounced, so typing does not re-resolve on every keystroke. */
	schedule(document: vscode.TextDocument, delay = 300): void {
		const key = document.uri.toString();
		clearTimeout(this.timers.get(key));
		this.timers.set(key, setTimeout(() => {
			this.timers.delete(key);
			this.update(document);
		}, delay));
	}

	update(document: vscode.TextDocument): void {
		if (document.isClosed) return;
		const diagnostics = this.projects.hosts(document).flatMap(h => h.problems()).map(p => {
			const range = new vscode.Range(document.positionAt(p.start), document.positionAt(p.end));
			const d = new vscode.Diagnostic(range, p.message, p.severity === "weak" ? vscode.DiagnosticSeverity.Information : vscode.DiagnosticSeverity.Warning);
			d.source = "itti";
			return d;
		});
		this.collection.set(document.uri, diagnostics);
	}

	clear(document: vscode.TextDocument): void {
		this.collection.delete(document.uri);
	}

	dispose(): void {
		this.timers.forEach(clearTimeout);
		this.collection.dispose();
	}
}
