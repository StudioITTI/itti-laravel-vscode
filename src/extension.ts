import * as path from "node:path";
import * as vscode from "vscode";
import { findRoot } from "./support/project";
import { Completions, Definitions, Diagnostics, Projects, SELECTOR } from "./vscode/providers";

export function activate(context: vscode.ExtensionContext) {
	const log = vscode.window.createOutputChannel("ITTI Laravel", { log: true });
	const projects = new Projects();
	const diagnostics = new Diagnostics(projects);
	const recheckOpen = () => vscode.workspace.textDocuments.forEach(d => diagnostics.schedule(d, 500));

	const roots = (vscode.workspace.workspaceFolders ?? [])
		.map(folder => findRoot(path.join(folder.uri.fsPath, "artisan")))
		.filter((root): root is string => root !== undefined);
	log.info(`Laravel projects: ${roots.join(", ") || "none"}`);

	const watcher = vscode.workspace.createFileSystemWatcher("**/*.{php,yaml,yml,json}");
	const onDisk = (uri: vscode.Uri) => {
		if (/node_modules|[\\/]vendor[\\/]|[\\/]storage[\\/]/.test(uri.fsPath)) return;
		projects.invalidate();
		recheckOpen();
	};

	context.subscriptions.push(
		log,
		diagnostics,
		watcher,
		watcher.onDidCreate(onDisk),
		watcher.onDidDelete(onDisk),
		watcher.onDidChange(onDisk),
		vscode.languages.registerDefinitionProvider(SELECTOR, new Definitions(projects)),
		vscode.languages.registerCompletionItemProvider(SELECTOR, new Completions(projects), ".", ":"),
		vscode.workspace.onDidOpenTextDocument(d => diagnostics.schedule(d, 0)),
		vscode.workspace.onDidChangeTextDocument(e => {
			if (e.document.uri.scheme !== "file") return;
			projects.changed(e.document.fileName, e.document.getText());
			diagnostics.schedule(e.document);
			// an edit to a lang file, a model or ModelSchema changes what other files resolve to
			if (/\.php$|ModelSchema\.yaml$/i.test(e.document.fileName)) recheckOpen();
		}),
		vscode.workspace.onDidCloseTextDocument(d => {
			projects.changed(d.fileName, undefined);
			diagnostics.clear(d);
		}),
	);
	vscode.workspace.textDocuments.forEach(d => diagnostics.schedule(d, 0));

	return { roots };
}

export function deactivate() {}
