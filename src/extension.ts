import * as path from "node:path";
import * as vscode from "vscode";
import { findRoot } from "./support/project";
import { IconPreviews, iconPreview, Lenses } from "./vscode/extras";
import { Completions, Definitions, Diagnostics, Projects, SELECTOR } from "./vscode/providers";
import { References, renameMethodCommand, Renames, TranslationFixes } from "./vscode/refactor";
import { Updates } from "./vscode/updates";

export function activate(context: vscode.ExtensionContext) {
	const log = vscode.window.createOutputChannel("ITTI Laravel", { log: true });
	const projects = new Projects();
	const diagnostics = new Diagnostics(projects);
	const lenses = new Lenses(projects);
	const icons = new IconPreviews(projects, context.globalStorageUri);
	const updates = new Updates(context, log);

	const timers = new Map<vscode.TextEditor, NodeJS.Timeout>();
	const decorate = (editor: vscode.TextEditor | undefined, delay = 300) => {
		if (!editor) return;
		clearTimeout(timers.get(editor));
		timers.set(editor, setTimeout(() => {
			timers.delete(editor);
			icons.update(editor);
		}, delay));
	};
	/** After an index changed: every open file may resolve differently now. */
	const recheckAll = () => {
		vscode.workspace.textDocuments.forEach(d => diagnostics.schedule(d, 500));
		vscode.window.visibleTextEditors.forEach(e => decorate(e, 500));
		lenses.refresh();
	};

	const roots = (vscode.workspace.workspaceFolders ?? [])
		.map(folder => findRoot(path.join(folder.uri.fsPath, "artisan")))
		.filter((root): root is string => root !== undefined);
	log.info(`Laravel projects: ${roots.join(", ") || "none"}`);

	const watcher = vscode.workspace.createFileSystemWatcher("**/*.{php,yaml,yml,json,vue,scss}");
	const onDisk = (uri: vscode.Uri) => {
		if (/node_modules[\\/](?!@mdi)|[\\/]vendor[\\/]|[\\/]storage[\\/]/.test(uri.fsPath)) return;
		projects.invalidate();
		recheckAll();
	};

	context.subscriptions.push(
		log,
		diagnostics,
		icons,
		updates,
		watcher,
		watcher.onDidCreate(onDisk),
		watcher.onDidDelete(onDisk),
		watcher.onDidChange(onDisk),
		vscode.languages.registerDefinitionProvider(SELECTOR, new Definitions(projects)),
		vscode.languages.registerCompletionItemProvider(SELECTOR, new Completions(projects, (d, icon) => iconPreview(projects, d, icon)), ".", ":", "-"),
		vscode.languages.registerCodeLensProvider(SELECTOR, lenses),
		vscode.languages.registerReferenceProvider(SELECTOR, new References(projects)),
		vscode.languages.registerRenameProvider(SELECTOR, new Renames(projects)),
		vscode.languages.registerCodeActionsProvider(SELECTOR, new TranslationFixes(projects), { providedCodeActionKinds: TranslationFixes.kinds }),
		vscode.commands.registerCommand("itti.renameMethod", () => renameMethodCommand(projects)),
		vscode.commands.registerCommand("itti.checkForUpdates", () => updates.check(true)),
		vscode.workspace.onDidOpenTextDocument(d => diagnostics.schedule(d, 0)),
		vscode.workspace.onDidChangeTextDocument(e => {
			if (e.document.uri.scheme !== "file") return;
			projects.changed(e.document.fileName, e.document.getText());
			diagnostics.schedule(e.document);
			decorate(vscode.window.visibleTextEditors.find(ed => ed.document === e.document));
			// an edit to a lang file (PHP or JSON), a model, a route file, a page or ModelSchema changes what other files resolve to
			if (/\.(php|vue|json)$|ModelSchema\.yaml$/i.test(e.document.fileName)) recheckAll();
		}),
		vscode.workspace.onDidCloseTextDocument(d => {
			projects.changed(d.fileName, undefined);
			diagnostics.clear(d);
		}),
		vscode.window.onDidChangeVisibleTextEditors(editors => editors.forEach(e => decorate(e, 0))),
	);
	vscode.workspace.textDocuments.forEach(d => diagnostics.schedule(d, 0));
	vscode.window.visibleTextEditors.forEach(e => decorate(e, 0));
	updates.start();

	return { roots };
}

export function deactivate() {}
