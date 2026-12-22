import * as vscode from "vscode";
import { isNewer, parseRelease, type Release } from "../support/updates";

const FEED = "https://github.com/StudioITTI/itti-laravel-vscode/releases/latest/download/latest.json";
const DAY = 24 * 60 * 60 * 1000;

/** Offers new GitHub releases as updates: VS Code itself only updates extensions from its marketplace. */
export class Updates implements vscode.Disposable {
	private timer: NodeJS.Timeout | undefined;
	private busy = false;

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly log: vscode.LogOutputChannel,
		private readonly feed = FEED,
	) {}

	/** Checks now and then daily; not when run from source or in tests. */
	start() {
		if (this.context.extensionMode !== vscode.ExtensionMode.Production) return;
		void this.check();
		this.timer = setInterval(() => void this.check(), DAY);
	}

	/** `manual`: the user asked, so also report "up to date" and a failed check. */
	async check(manual = false) {
		if (this.busy && !manual) return;
		this.busy = true;
		try {
			const release = parseRelease(await (await this.get(this.feed, 15_000)).json());
			const current: string = this.context.extension.packageJSON.version;
			if (isNewer(release.version, current)) await this.offer(release, current);
			else if (manual) void vscode.window.showInformationMessage(`ITTI Laravel ${current} is up to date.`);
		}
		catch (error) {
			this.log.warn(`Update check failed: ${error}`);
			if (manual) void vscode.window.showErrorMessage(`ITTI Laravel: update check failed. ${error}`);
		}
		finally {
			this.busy = false;
		}
	}

	private async offer(release: Release, current: string) {
		const answer = await vscode.window.showInformationMessage(`ITTI Laravel ${release.version} is available (installed: ${current}).`, "Update", "Later");
		if (answer !== "Update") return;
		try {
			await vscode.window.withProgress(
				{ location: vscode.ProgressLocation.Notification, title: `Updating ITTI Laravel to ${release.version}…` },
				() => this.install(release),
			);
		}
		catch (error) {
			this.log.error(`Update failed: ${error}`);
			void vscode.window.showErrorMessage(`ITTI Laravel: update failed. ${error}`);
			return;
		}
		const reload = await vscode.window.showInformationMessage(`ITTI Laravel ${release.version} is installed. Reload the window to use it.`, "Reload");
		if (reload) await vscode.commands.executeCommand("workbench.action.reloadWindow");
	}

	async install(release: Release) {
		const bytes = new Uint8Array(await (await this.get(release.vsix, 120_000)).arrayBuffer());
		// globalStorageUri has the scheme vscode-userdata, which the install command rejects
		const file = vscode.Uri.joinPath(vscode.Uri.file(this.context.globalStorageUri.fsPath), `update-${release.version}.vsix`);
		await vscode.workspace.fs.writeFile(file, bytes);
		try {
			await vscode.commands.executeCommand("workbench.extensions.installExtension", file);
		}
		finally {
			await vscode.workspace.fs.delete(file);
		}
	}

	private async get(url: string, timeout: number): Promise<Response> {
		const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
		if (!response.ok) throw new Error(`${response.status} for ${url}`);
		return response;
	}

	dispose() {
		clearInterval(this.timer);
	}
}
