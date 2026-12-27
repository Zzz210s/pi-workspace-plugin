#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const resolver = require("../lib/resolver.js");

const HELP = `pi-workspace-plugin - workspace-scoped plugin discovery for Pi

Usage:
  pi-workspace-plugin [run] [pi args...]   Launch Pi with the nearest workspace's plugins/resources/MCP
  pi-workspace-plugin resolve [pi args...] Print the resolved Pi CLI arguments as JSON
  pi-workspace-plugin status               Show the active workspace and discovered resources
  pi-workspace-plugin init [directory]     Create a .pi-workspace starter in a directory (default: cwd)
  pi-workspace-plugin help                 Show this help

Workspace marker:
  <workspace-root>/.pi-workspace/workspace.json

Environment:
  PI_WORKSPACE_DISABLE=1       Disable workspace resolution
  PI_WORKSPACE_PI_BIN=/path    Override the Pi executable used by "run"
`;

function printJson(value) {
	process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function resolveArgs(args) {
	return resolver.resolveWorkspaceArgs(args, { cwd: process.cwd() });
}

function cmdResolve(args) {
	printJson(resolveArgs(args));
}

function quoteCmdArg(arg) {
	if (/[\s"&|<>^()]/.test(arg)) {
		return `"${arg.replace(/"/g, '""')}"`;
	}
	return arg;
}

function cmdRun(args) {
	const resolved = resolveArgs(args);
	const piBin = process.env.PI_WORKSPACE_PI_BIN || "pi";
	let result;
	if (process.platform === "win32") {
		const command = [quoteCmdArg(piBin), ...resolved.map(quoteCmdArg)].join(" ");
		result = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command], {
			stdio: "inherit",
		});
	} else {
		result = spawnSync(piBin, resolved, { stdio: "inherit" });
	}
	if (result.error) {
		console.error(`[pi-workspace-plugin] Failed to launch Pi (${piBin}): ${result.error.message}`);
		process.exitCode = 1;
		return;
	}
	process.exitCode = result.status ?? (result.signal ? 1 : 0);
}

function cmdStatus() {
	const state = resolver.discoverWorkspace(process.cwd());
	if (!state) {
		printJson({ workspace: null });
		return;
	}
	const resources = resolver.discoverWorkspaceResources(state.workspace);
	printJson({
		root: state.workspace.root,
		manifest: state.workspace.manifestPath,
		manifestData: state.manifest,
		plugins: resolver.discoverPlugins(state.workspace, state.manifest),
		resources,
	});
}

function cmdInit(args) {
	const target = path.resolve(process.cwd(), args[0] || ".");
	if (!fs.existsSync(target)) fs.mkdirSync(target, { recursive: true });
	const manifestDir = path.join(target, ".pi-workspace");
	const manifestPath = path.join(manifestDir, "workspace.json");
	if (fs.existsSync(manifestPath)) {
		console.error(`[pi-workspace-plugin] Workspace already exists: ${manifestPath}`);
		process.exitCode = 1;
		return;
	}
	fs.mkdirSync(manifestDir, { recursive: true });
	for (const dir of ["packages", "extensions", "skills", "prompts", "themes"]) {
		fs.mkdirSync(path.join(manifestDir, dir), { recursive: true });
	}
	fs.writeFileSync(
		manifestPath,
		`${JSON.stringify({ autoDiscover: true, packages: [], mcp: true }, null, 2)}\n`,
		"utf8",
	);
	console.log(`Created ${manifestPath}`);
}

const [command, ...rest] = process.argv.slice(2);
switch (command) {
	case undefined:
		cmdRun(rest);
		break;
	case "run":
		cmdRun(rest);
		break;
	case "resolve":
		cmdResolve(rest);
		break;
	case "status":
		cmdStatus();
		break;
	case "init":
		cmdInit(rest);
		break;
	case "help":
	case "--help":
	case "-h":
		process.stdout.write(HELP);
		break;
	default:
		if (command.startsWith("-")) cmdRun([command, ...rest]);
		else {
			console.error(`Unknown command: ${command}\n`);
			process.stderr.write(HELP);
			process.exitCode = 1;
		}
}
