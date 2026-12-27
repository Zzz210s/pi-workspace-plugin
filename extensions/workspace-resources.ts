import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";
import type { ExtensionAPI, McpServerConfig } from "@earendil-works/pi-coding-agent";

type Workspace = {
	root: string;
	manifestDir: string;
	manifestPath: string;
};

type Manifest = Record<string, unknown>;

type Resolver = {
	findWorkspaceRoot(startDir: string): Workspace | undefined;
	discoverWorkspace(startDir: string): { workspace: Workspace; manifest: Manifest } | undefined;
	discoverWorkspaceResources(workspace: Workspace): {
		extensions: string[];
		skills: string[];
		prompts: string[];
		themes: string[];
	};
	resolveWorkspaceArgs(args: string[], options?: Record<string, unknown>): string[];
};

const require = createRequire(import.meta.url);
const resolver = require("../lib/resolver.js") as Resolver;

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJsonObject(filePath: string): Record<string, unknown> | undefined {
	try {
		const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
		return isObject(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

function isRelativePathLike(value: unknown): value is string {
	return (
		typeof value === "string" &&
		(value.startsWith("./") || value.startsWith("../") || value.startsWith(".\\") || value.startsWith("..\\"))
	);
}

function absolutizeServer(server: Record<string, unknown>, baseDir: string): Record<string, unknown> {
	const out = { ...server };
	if (isRelativePathLike(out.cwd)) out.cwd = path.resolve(baseDir, out.cwd);
	if (isRelativePathLike(out.command)) out.command = path.resolve(baseDir, out.command);
	if (Array.isArray(out.args)) {
		out.args = out.args.map((arg: unknown) => {
			if (typeof arg !== "string" || arg.startsWith("-") || arg.startsWith("@")) return arg;
			if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(arg)) return arg;
			if (isRelativePathLike(arg)) return path.resolve(baseDir, arg);
			if (arg.includes("/") || arg.includes("\\") || path.extname(arg)) {
				const candidate = path.resolve(baseDir, arg);
				if (fs.existsSync(candidate)) return candidate;
			}
			return arg;
		});
	}
	return out;
}

function collectMcpServers(state: { workspace: Workspace; manifest: Manifest }): Record<string, McpServerConfig> {
	if (state.manifest.mcp === false) return {};
	const sources: Array<{ file: string; baseDir: string }> = [];
	const rootMcp = path.join(state.workspace.root, ".mcp.json");
	const workspaceMcp = path.join(state.workspace.manifestDir, "mcp.json");
	if (fs.existsSync(rootMcp)) sources.push({ file: rootMcp, baseDir: state.workspace.root });
	if (fs.existsSync(workspaceMcp)) sources.push({ file: workspaceMcp, baseDir: state.workspace.manifestDir });

	const merged: Record<string, McpServerConfig> = {};
	for (const source of sources) {
		const config = readJsonObject(source.file);
		if (!config || !isObject(config.mcpServers)) continue;
		for (const [name, server] of Object.entries(config.mcpServers)) {
			if (!isObject(server)) continue;
			merged[name] = absolutizeServer(server, source.baseDir) as McpServerConfig;
		}
	}
	return merged;
}

function launcherAlreadyInjected(workspace: Workspace): boolean {
	// The wrapper/launcher resolver passes workspace resources and --mcp-config
	// explicitly. In that mode the extension stays passive so resources are not
	// registered twice.
	const argv = process.argv.slice(2);
	return argv.some(
		(arg) =>
			typeof arg === "string" &&
			(arg.includes(workspace.manifestDir) || arg.includes(path.join(workspace.manifestDir, ".runtime"))),
	);
}

export default function workspacePlugin(pi: ExtensionAPI): void {
	const initial = resolver.discoverWorkspace(process.cwd());
	if (!initial || launcherAlreadyInjected(initial.workspace)) return;

	pi.on("resources_discover", (event) => {
		const state = resolver.discoverWorkspace(event.cwd) ?? initial;
		const resources = resolver.discoverWorkspaceResources(state.workspace);
		return {
			skillPaths: resources.skills,
			promptPaths: resources.prompts,
			themePaths: resources.themes,
		};
	});

	if (typeof pi.registerMcpServer === "function") {
		const servers = collectMcpServers(initial);
		for (const [name, config] of Object.entries(servers)) {
			try {
				pi.registerMcpServer(name, config);
			} catch (error) {
				console.error(
					`[pi-workspace-plugin] Failed to register MCP server "${name}": ${
						error instanceof Error ? error.message : String(error)
					}`,
				);
			}
		}
	}
}
