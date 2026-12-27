"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const resolver = require("../lib/resolver.js");

function write(file, content) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content, "utf8");
}

function makeWorkspace() {
	const base = fs.mkdtempSync(path.join(os.tmpdir(), "pi-workspace-plugin-"));
	const root = path.join(base, "project");
	const manifestDir = path.join(root, ".pi-workspace");
	write(path.join(manifestDir, "workspace.json"), JSON.stringify({ autoDiscover: true, packages: [], mcp: true }));
	write(path.join(manifestDir, "packages", "demo-pkg", "package.json"), JSON.stringify({ name: "demo-pkg" }));
	write(path.join(manifestDir, "packages", "standalone.ts"), "export default function () {}\n");
	write(path.join(manifestDir, "extensions", "local.ts"), "export default function () {}\n");
	write(path.join(manifestDir, "skills", "my-skill", "SKILL.md"), "---\nname: my-skill\ndescription: demo\n---\n");
	write(path.join(manifestDir, "prompts", "hello.md"), "# Hello\n");
	write(path.join(manifestDir, "themes", "ocean.json"), "{}\n");
	write(
		path.join(root, ".mcp.json"),
		JSON.stringify({
			mcpServers: {
				root: { command: "node", args: ["./root-server.js"], cwd: "./tools" },
				shared: { command: "root-cmd" },
			},
		}),
	);
	write(
		path.join(manifestDir, "mcp.json"),
		JSON.stringify({
			mcpServers: {
				shared: { command: "workspace-cmd" },
				workspace: { command: "./bin/mcp.js" },
			},
		}),
	);
	const nested = path.join(root, "a", "b");
	fs.mkdirSync(nested, { recursive: true });
	const agentDir = path.join(base, "agent");
	fs.mkdirSync(agentDir, { recursive: true });
	return { base, root, manifestDir, nested, agentDir };
}

test("findWorkspaceRoot finds the nearest ancestor marker", () => {
	const ws = makeWorkspace();
	const found = resolver.findWorkspaceRoot(ws.nested);
	assert.equal(found.root, ws.root);
	assert.equal(found.manifestDir, ws.manifestDir);
});

test("resolveWorkspaceArgs injects packages, resources and merged MCP config", () => {
	const ws = makeWorkspace();
	const args = resolver.resolveWorkspaceArgs(["hello"], { cwd: ws.nested, agentDir: ws.agentDir });
	assert.equal(args.at(-1), "hello");

	const pluginIndex = args.indexOf("-e");
	assert.notEqual(pluginIndex, -1);
	assert.ok(args.includes(path.join(ws.manifestDir, "packages", "demo-pkg")));
	assert.ok(args.includes(path.join(ws.manifestDir, "packages", "standalone.ts")));
	assert.ok(args.includes(path.join(ws.manifestDir, "extensions", "local.ts")));

	const skillIndex = args.indexOf("--skill");
	assert.equal(args[skillIndex + 1], path.join(ws.manifestDir, "skills", "my-skill"));
	const promptIndex = args.indexOf("--prompt-template");
	assert.equal(args[promptIndex + 1], path.join(ws.manifestDir, "prompts", "hello.md"));
	const themeIndex = args.indexOf("--theme");
	assert.equal(args[themeIndex + 1], path.join(ws.manifestDir, "themes", "ocean.json"));

	const mcpIndex = args.indexOf("--mcp-config");
	assert.notEqual(mcpIndex, -1);
	const mergedPath = args[mcpIndex + 1];
	assert.equal(mergedPath, path.join(ws.manifestDir, ".runtime", "mcp.json"));
	const merged = JSON.parse(fs.readFileSync(mergedPath, "utf8"));
	assert.equal(merged.mcpServers.shared.command, "workspace-cmd");
	assert.equal(merged.mcpServers.root.command, "node");
	assert.equal(merged.mcpServers.root.cwd, path.join(ws.root, "tools"));
	assert.equal(merged.mcpServers.root.args[0], path.join(ws.root, "root-server.js"));
	assert.equal(merged.mcpServers.workspace.command, path.join(ws.manifestDir, "bin", "mcp.js"));
});

test("explicit flags are not duplicated and management commands bypass injection", () => {
	const ws = makeWorkspace();
	const skillPath = path.join(ws.manifestDir, "skills", "my-skill");
	const args = resolver.resolveWorkspaceArgs(["--skill", skillPath, "hello"], { cwd: ws.root, agentDir: ws.agentDir });
	const count = args.filter((arg, i) => arg === "--skill" && args[i + 1] === skillPath).length;
	assert.equal(count, 1);

	const management = resolver.resolveWorkspaceArgs(["install", "some-pkg"], { cwd: ws.root, agentDir: ws.agentDir });
	assert.deepEqual(management, ["install", "some-pkg"]);
});

test("no-extensions, explicit mcp-config, and disable env are respected", () => {
	const ws = makeWorkspace();
	assert.deepEqual(resolver.resolveWorkspaceArgs(["-ne", "hello"], { cwd: ws.root }), ["-ne", "hello"]);
	const withMcp = resolver.resolveWorkspaceArgs(["--mcp-config", "x.json", "hello"], { cwd: ws.root });
	assert.equal(withMcp.filter((arg) => arg === "--mcp-config").length, 1);
	assert.equal(withMcp.at(-1), "hello");
	assert.ok(withMcp.includes("--skill"));
	const original = process.env.PI_WORKSPACE_DISABLE;
	process.env.PI_WORKSPACE_DISABLE = "1";
	try {
		assert.deepEqual(resolver.resolveWorkspaceArgs(["hello"], { cwd: ws.root }), ["hello"]);
	} finally {
		if (original === undefined) delete process.env.PI_WORKSPACE_DISABLE;
		else process.env.PI_WORKSPACE_DISABLE = original;
	}
});
