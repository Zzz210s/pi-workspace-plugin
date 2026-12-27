"use strict";

/**
 * Workspace plugin resolver for Pi.
 *
 * A workspace is marked by `<root>/.pi-workspace/workspace.json`.
 * Starting at the current working directory, the nearest ancestor marker wins.
 * Standard Pi packages/extension files found in the workspace are passed to Pi
 * through `-e/--extension`; an optional merged MCP config is passed through
 * `--mcp-config` for pi-mcp-adapter.
 *
 * The resolver is intentionally dependency-free so it can run from the Pi
 * launcher before Pi itself is started.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MARKER_DIR = ".pi-workspace";
const MANIFEST_NAME = "workspace.json";
const PLUGIN_EXTENSIONS = new Set([".ts", ".js", ".mjs", ".cjs"]);
const MANAGEMENT_COMMANDS = new Set([
	"install",
	"remove",
	"uninstall",
	"update",
	"list",
	"config",
	"auth",
	"mcp",
]);
const SKIP_FLAGS = new Set(["--help", "-h", "--version", "-v", "--export", "--list-models"]);

function warn(message) {
	console.error(`[pi-workspace-plugin] ${message}`);
}

function isFile(filePath) {
	try {
		return fs.statSync(filePath).isFile();
	} catch {
		return false;
	}
}

function isDirectory(dirPath) {
	try {
		return fs.statSync(dirPath).isDirectory();
	} catch {
		return false;
	}
}

function pathKey(p) {
	let resolved = p;
	try {
		resolved = fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p);
	} catch {
		resolved = path.resolve(p);
	}
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function readJson(filePath, label) {
	try {
		const text = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
		return { ok: true, value: JSON.parse(text) };
	} catch (error) {
		warn(`Cannot read ${label} (${filePath}): ${error instanceof Error ? error.message : String(error)}`);
		return { ok: false };
	}
}

function findWorkspaceRoot(startDir) {
	let dir = path.resolve(startDir);
	while (true) {
		const manifestDir = path.join(dir, MARKER_DIR);
		const manifestPath = path.join(manifestDir, MANIFEST_NAME);
		if (isFile(manifestPath)) {
			return { root: dir, manifestDir, manifestPath };
		}
		const parent = path.dirname(dir);
		if (parent === dir) return undefined;
		dir = parent;
	}
}

function looksLikePluginDirectory(dir) {
	if (!isDirectory(dir)) return false;
	if (isFile(path.join(dir, "package.json"))) return true;
	if (isFile(path.join(dir, "index.ts")) || isFile(path.join(dir, "index.js"))) return true;
	for (const name of ["extensions", "skills", "prompts", "themes"]) {
		if (isDirectory(path.join(dir, name))) return true;
	}
	return false;
}

function resolvePluginPath(candidate, root, manifestDir) {
	if (path.isAbsolute(candidate)) return candidate;
	const fromRoot = path.resolve(root, candidate);
	if (fs.existsSync(fromRoot)) return fromRoot;
	const fromManifest = path.resolve(manifestDir, candidate);
	if (fs.existsSync(fromManifest)) return fromManifest;
	return fromRoot;
}

function discoverPlugins(workspace, manifest) {
	const entries = [];
	const seen = new Set();
	const add = (candidate) => {
		if (!candidate) return;
		const resolved = path.resolve(candidate);
		if (!fs.existsSync(resolved)) return;
		const key = pathKey(resolved);
		if (seen.has(key)) return;
		seen.add(key);
		entries.push(resolved);
	};

	// Auto-discovered packages/files under .pi-workspace/packages (or packagesDir).
	if (manifest.autoDiscover !== false) {
		const packagesDirName =
			typeof manifest.packagesDir === "string" && manifest.packagesDir.trim()
				? manifest.packagesDir.trim()
				: "packages";
		const packagesDir = path.resolve(workspace.manifestDir, packagesDirName);
		if (isDirectory(packagesDir)) {
			let names = [];
			try {
				names = fs.readdirSync(packagesDir).sort((a, b) => a.localeCompare(b));
			} catch (error) {
				warn(`Cannot scan ${packagesDir}: ${error instanceof Error ? error.message : String(error)}`);
			}
			for (const name of names) {
				if (name.startsWith(".") || name === "node_modules") continue;
				const candidate = path.join(packagesDir, name);
				if (isDirectory(candidate)) {
					if (looksLikePluginDirectory(candidate)) add(candidate);
					continue;
				}
				if (PLUGIN_EXTENSIONS.has(path.extname(name).toLowerCase())) add(candidate);
			}
		}
	}

	// Explicit package list. Paths are relative to the workspace root; if a path
	// is missing there, it is also tried relative to .pi-workspace.
	let explicit = manifest.packages;
	if (typeof explicit === "string") explicit = [explicit];
	if (Array.isArray(explicit)) {
		for (const entry of explicit) {
			if (typeof entry !== "string" || !entry.trim()) continue;
			const resolved = resolvePluginPath(entry.trim(), workspace.root, workspace.manifestDir);
			if (!fs.existsSync(resolved)) {
				warn(`Workspace package not found: ${entry}`);
				continue;
			}
			if (isDirectory(resolved) || isFile(resolved)) add(resolved);
		}
	}

	return entries;
}

function isOptionArg(arg, names) {
	return names.includes(arg);
}

function normalizeExistingExtension(value, cwd) {
	if (typeof value !== "string" || !value) return undefined;
	if (value.startsWith("builtin:")) return value;
	return pathKey(path.resolve(cwd, value));
}

function parseCliArgs(args, cwd) {
	const state = {
		skipAll: false,
		noExtensions: false,
		noMcp: false,
		hasMcpConfig: false,
		agentDirArg: undefined,
		existingExtensions: new Set(),
		existingSkills: new Set(),
		existingPrompts: new Set(),
		existingThemes: new Set(),
	};
	if (args.length > 0 && MANAGEMENT_COMMANDS.has(args[0])) {
		state.skipAll = true;
		return state;
	}
	if (process.env.PI_WORKSPACE_DISABLE && /^(1|true|yes|on)$/i.test(process.env.PI_WORKSPACE_DISABLE)) {
		state.skipAll = true;
		return state;
	}
	let terminated = false;
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (terminated) break;
		if (arg === "--") {
			terminated = true;
			break;
		}
		if (SKIP_FLAGS.has(arg)) {
			state.skipAll = true;
			return state;
		}
		if (arg === "--no-extensions" || arg === "-ne") {
			state.noExtensions = true;
		}
		if (arg === "--no-mcp") {
			state.noMcp = true;
		}
		if (arg === "-e" || arg === "--extension") {
			const value = args[i + 1];
			if (value !== undefined) {
				const key = normalizeExistingExtension(value, cwd);
				if (key) state.existingExtensions.add(key);
				i++;
			}
			continue;
		}
		if (arg.startsWith("--extension=")) {
			const key = normalizeExistingExtension(arg.slice("--extension=".length), cwd);
			if (key) state.existingExtensions.add(key);
			continue;
		}
		if (arg === "--skill") {
			const value = args[i + 1];
			if (value !== undefined) {
				const key = normalizeExistingExtension(value, cwd);
				if (key) state.existingSkills.add(key);
				i++;
			}
			continue;
		}
		if (arg.startsWith("--skill=")) {
			const key = normalizeExistingExtension(arg.slice("--skill=".length), cwd);
			if (key) state.existingSkills.add(key);
			continue;
		}
		if (arg === "--prompt-template") {
			const value = args[i + 1];
			if (value !== undefined) {
				const key = normalizeExistingExtension(value, cwd);
				if (key) state.existingPrompts.add(key);
				i++;
			}
			continue;
		}
		if (arg.startsWith("--prompt-template=")) {
			const key = normalizeExistingExtension(arg.slice("--prompt-template=".length), cwd);
			if (key) state.existingPrompts.add(key);
			continue;
		}
		if (arg === "--theme") {
			const value = args[i + 1];
			if (value !== undefined) {
				const key = normalizeExistingExtension(value, cwd);
				if (key) state.existingThemes.add(key);
				i++;
			}
			continue;
		}
		if (arg.startsWith("--theme=")) {
			const key = normalizeExistingExtension(arg.slice("--theme=".length), cwd);
			if (key) state.existingThemes.add(key);
			continue;
		}
		if (arg === "--mcp-config") {
			state.hasMcpConfig = true;
			if (args[i + 1] !== undefined && !args[i + 1].startsWith("-")) i++;
			continue;
		}
		if (arg.startsWith("--mcp-config=")) {
			state.hasMcpConfig = true;
			continue;
		}
		if (arg === "--agent-dir" && args[i + 1] !== undefined) {
			state.agentDirArg = args[i + 1];
			i++;
			continue;
		}
		if (arg.startsWith("--agent-dir=")) {
			state.agentDirArg = arg.slice("--agent-dir=".length);
			continue;
		}
	}
	return state;
}

function isRelativePathLike(value) {
	return typeof value === "string" && (value.startsWith("./") || value.startsWith("../") || value.startsWith(".\\") || value.startsWith("..\\"));
}

function absolutizeServer(server, baseDir) {
	if (!server || typeof server !== "object" || Array.isArray(server)) return server;
	const out = { ...server };
	if (isRelativePathLike(out.cwd)) out.cwd = path.resolve(baseDir, out.cwd);
	if (isRelativePathLike(out.command)) out.command = path.resolve(baseDir, out.command);
	if (Array.isArray(out.args)) {
		out.args = out.args.map((arg) => {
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

function resolveAgentDir(options, cliState) {
	if (cliState.agentDirArg) return path.resolve(options.cwd, cliState.agentDirArg);
	if (options.agentDir) return options.agentDir;
	if (process.env.PI_CODING_AGENT_DIR) return process.env.PI_CODING_AGENT_DIR;
	return path.join(os.homedir(), ".pi", "agent");
}

function buildMergedMcpConfig(workspace, manifest, options, cliState) {
	if (manifest.mcp === false) return undefined;
	const sourceFiles = [];
	const rootMcp = path.join(workspace.root, ".mcp.json");
	const workspaceMcp = path.join(workspace.manifestDir, "mcp.json");
	if (isFile(rootMcp)) sourceFiles.push({ path: rootMcp, baseDir: workspace.root, label: "workspace root .mcp.json" });
	if (isFile(workspaceMcp)) sourceFiles.push({ path: workspaceMcp, baseDir: workspace.manifestDir, label: ".pi-workspace/mcp.json" });
	if (sourceFiles.length === 0) return undefined;

	const agentDir = resolveAgentDir(options, cliState);
	const globalAdapterPath = path.join(agentDir, "mcp-adapter.json");
	let merged = {};
	if (isFile(globalAdapterPath)) {
		const globalRead = readJson(globalAdapterPath, "global mcp-adapter.json");
		if (!globalRead.ok) return { error: true };
		if (!globalRead.value || typeof globalRead.value !== "object" || Array.isArray(globalRead.value)) {
			warn(`Ignoring invalid global mcp-adapter.json: ${globalAdapterPath}`);
			return { error: true };
		}
		merged = { ...globalRead.value };
	}

	const mergedServers =
		merged.mcpServers && typeof merged.mcpServers === "object" && !Array.isArray(merged.mcpServers)
			? { ...merged.mcpServers }
			: {};
	for (const source of sourceFiles) {
		const read = readJson(source.path, source.label);
		if (!read.ok) return { error: true };
		const config = read.value;
		if (!config || typeof config !== "object" || Array.isArray(config)) {
			warn(`Invalid MCP config (${source.path}): expected a JSON object`);
			return { error: true };
		}
		if (config.mcpServers !== undefined) {
			if (!config.mcpServers || typeof config.mcpServers !== "object" || Array.isArray(config.mcpServers)) {
				warn(`Invalid mcpServers in ${source.path}: expected an object`);
				return { error: true };
			}
			for (const [name, server] of Object.entries(config.mcpServers)) {
				mergedServers[name] = absolutizeServer(server, source.baseDir);
			}
		}
		if (config.settings && typeof config.settings === "object" && !Array.isArray(config.settings)) {
			merged.settings = { ...(merged.settings || {}), ...config.settings };
		}
	}
	merged.mcpServers = mergedServers;

	const runtimeDir = path.join(workspace.manifestDir, ".runtime");
	const outputPath = path.join(runtimeDir, "mcp.json");
	const output = `${JSON.stringify(merged, null, 2)}\n`;
	try {
		fs.mkdirSync(runtimeDir, { recursive: true });
		let current;
		try {
			current = fs.readFileSync(outputPath, "utf8");
		} catch {
			current = undefined;
		}
		if (current !== output) fs.writeFileSync(outputPath, output, "utf8");
		return { path: outputPath };
	} catch (error) {
		warn(`Cannot write merged MCP config (${outputPath}): ${error instanceof Error ? error.message : String(error)}`);
		return { error: true };
	}
}

function discoverWorkspaceResources(workspace) {
	const resources = { extensions: [], skills: [], prompts: [], themes: [] };
	const manifestDir = workspace.manifestDir;

	const extensionsDir = path.join(manifestDir, "extensions");
	if (isDirectory(extensionsDir)) {
		try {
			for (const name of fs.readdirSync(extensionsDir).sort((a, b) => a.localeCompare(b))) {
				if (name.startsWith(".")) continue;
				const candidate = path.join(extensionsDir, name);
				if (isDirectory(candidate) || PLUGIN_EXTENSIONS.has(path.extname(name).toLowerCase())) {
					resources.extensions.push(candidate);
				}
			}
		} catch (error) {
			warn(`Cannot scan ${extensionsDir}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	const skillsDir = path.join(manifestDir, "skills");
	if (isDirectory(skillsDir)) {
		if (isFile(path.join(skillsDir, "SKILL.md"))) {
			resources.skills.push(skillsDir);
		} else {
			try {
				for (const name of fs.readdirSync(skillsDir).sort((a, b) => a.localeCompare(b))) {
					if (name.startsWith(".")) continue;
					const candidate = path.join(skillsDir, name);
					if (isDirectory(candidate) && isFile(path.join(candidate, "SKILL.md"))) {
						resources.skills.push(candidate);
					} else if (isFile(candidate) && candidate.toLowerCase().endsWith(".md")) {
						resources.skills.push(candidate);
					}
				}
			} catch (error) {
				warn(`Cannot scan ${skillsDir}: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
	}

	for (const [dirName, extension, bucket] of [
		["prompts", ".md", resources.prompts],
		["themes", ".json", resources.themes],
	]) {
		const resourceDir = path.join(manifestDir, dirName);
		if (!isDirectory(resourceDir)) continue;
		try {
			for (const name of fs.readdirSync(resourceDir).sort((a, b) => a.localeCompare(b))) {
				if (name.startsWith(".")) continue;
				const candidate = path.join(resourceDir, name);
				if (isFile(candidate) && candidate.toLowerCase().endsWith(extension)) bucket.push(candidate);
			}
		} catch (error) {
			warn(`Cannot scan ${resourceDir}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	return resources;
}

function discoverWorkspace(startDir) {
	const workspace = findWorkspaceRoot(startDir);
	if (!workspace) return undefined;
	const manifestRead = readJson(workspace.manifestPath, "workspace manifest");
	if (!manifestRead.ok) return undefined;
	const manifest = manifestRead.value;
	if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
		warn(`Invalid workspace manifest (${workspace.manifestPath}): expected a JSON object`);
		return undefined;
	}
	return { workspace, manifest };
}

function resolveWorkspaceArgs(args, options = {}) {
	const inputArgs = Array.isArray(args) ? args : [];
	const cwd = path.resolve(options.cwd || process.cwd());
	try {
		const cliState = parseCliArgs(inputArgs, cwd);
		if (cliState.skipAll || cliState.noExtensions) return inputArgs;

		const workspace = findWorkspaceRoot(cwd);
		if (!workspace) return inputArgs;

		const manifestRead = readJson(workspace.manifestPath, "workspace manifest");
		if (!manifestRead.ok) return inputArgs;
		const manifest = manifestRead.value;
		if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
			warn(`Invalid workspace manifest (${workspace.manifestPath}): expected a JSON object`);
			return inputArgs;
		}

		const injected = [];
		const addedExtensions = new Set();
		const addExtension = (pluginPath, flag = "-e") => {
			const key = pathKey(pluginPath);
			if (cliState.existingExtensions.has(key) || addedExtensions.has(key)) return;
			addedExtensions.add(key);
			injected.push(flag, pluginPath);
		};
		const plugins = discoverPlugins(workspace, manifest);
		for (const pluginPath of plugins) addExtension(pluginPath);

		const resources = discoverWorkspaceResources(workspace);
		for (const extensionPath of resources.extensions) addExtension(extensionPath);
		for (const [bucket, existing, flag] of [
			[resources.skills, cliState.existingSkills, "--skill"],
			[resources.prompts, cliState.existingPrompts, "--prompt-template"],
			[resources.themes, cliState.existingThemes, "--theme"],
		]) {
			const added = new Set();
			for (const resourcePath of bucket) {
				const key = pathKey(resourcePath);
				if (existing.has(key) || added.has(key)) continue;
				added.add(key);
				injected.push(flag, resourcePath);
			}
		}

		if (!cliState.noMcp && !cliState.hasMcpConfig) {
			const mergedMcp = buildMergedMcpConfig(workspace, manifest, { ...options, cwd }, cliState);
			if (mergedMcp && mergedMcp.path) {
				injected.push("--mcp-config", mergedMcp.path);
			}
		}

		if (injected.length === 0) return inputArgs;
		return [...injected, ...inputArgs];
	} catch (error) {
		warn(`Workspace resolution failed: ${error instanceof Error ? error.message : String(error)}`);
		return inputArgs;
	}
}

module.exports = {
	resolveWorkspaceArgs,
	findWorkspaceRoot,
	discoverPlugins,
	discoverWorkspaceResources,
	discoverWorkspace,
};

if (require.main === module) {
	const args = process.argv.slice(2);
	const resolved = resolveWorkspaceArgs(args, {
		cwd: process.env.PI_WORKSPACE_CWD || process.cwd(),
		agentDir: process.env.PI_WORKSPACE_AGENT_DIR || undefined,
	});
	process.stdout.write(JSON.stringify(resolved));
}
