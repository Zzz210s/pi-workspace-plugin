# pi-workspace-plugin

Workspace-scoped plugin loader, resource provider, and MCP bridge for [Pi](https://pi.dev).

A project can keep its Pi plugins and resources in a `.pi-workspace/` directory at its root. Running Pi from the project root or any subdirectory automatically finds the nearest `.pi-workspace/workspace.json` and loads:

- Pi packages and extension files
- workspace extensions
- skills
- prompt templates
- themes
- workspace MCP servers (merged from `.mcp.json` and `.pi-workspace/mcp.json`)

The package is published to npm with the `pi-package` keyword, so it is eligible for the [Pi package gallery](https://pi.dev/packages).

## Install

### As a Pi package

```bash
pi install npm:pi-workspace-plugin
```

This loads the bundled extension. In normal Pi sessions the extension contributes workspace skills, prompts, themes, and registers workspace MCP servers through `pi.registerMcpServer()`. It does not need any npm dependencies at runtime.

### Full launcher mode (loads workspace extensions and packages too)

Pi extensions cannot dynamically load other Pi extensions/packages through the `resources_discover` hook. To load everything under `.pi-workspace/packages` and `.pi-workspace/extensions` as real Pi extensions, use the bundled CLI wrapper:

```bash
npx pi-workspace-plugin run            # same as: pi-workspace-plugin run [pi args...]
npx pi-workspace-plugin resolve --help # inspect the injected args
```

Or make it transparent with a launcher integration: resolve the workspace args in your `pi` launcher before spawning Pi. The resolver is a dependency-free CommonJS module:

```js
const { resolveWorkspaceArgs } = require("pi-workspace-plugin/lib/resolver.js");
const args = resolveWorkspaceArgs(process.argv.slice(2), { cwd: process.cwd() });
// spawn Pi with `args`
```

When the wrapper/launcher already injected workspace resources and `--mcp-config`, the bundled extension detects this and stays passive, avoiding duplicate resources.

## Workspace layout

```
<project-root>/
  .pi-workspace/
    workspace.json        # marker + optional manifest
    packages/             # auto-discovered Pi packages / extension files
    extensions/           # workspace extension files or directories
    skills/               # skill dirs with SKILL.md or standalone .md skills
    prompts/              # prompt templates (.md)
    themes/               # themes (.json)
    mcp.json              # optional workspace MCP servers
  .mcp.json               # optional project MCP servers
```

The nearest ancestor containing `.pi-workspace/workspace.json` wins. A simple manifest is enough:

```json
{
  "autoDiscover": true,
  "packages": [],
  "mcp": true
}
```

`workspace.json` fields:

| Field | Description |
| --- | --- |
| `autoDiscover` | Scan `.pi-workspace/packages/` (default `true`). |
| `packagesDir` | Override the packages directory name, relative to `.pi-workspace/`. |
| `packages` | Explicit package paths or extension files. Relative paths are tried from the workspace root first, then `.pi-workspace/`. |
| `mcp` | Set `false` to disable MCP merging. |

Packages can be a directory with `package.json` / `index.ts` / `index.js` / conventional `extensions`, `skills`, `prompts`, `themes` folders, or a single `.ts`/`.js`/`.mjs`/`.cjs` extension file.

## CLI

```text
pi-workspace-plugin [run] [pi args...]    Launch Pi with workspace injection
pi-workspace-plugin resolve [pi args...]  Print resolved Pi CLI args as JSON
pi-workspace-plugin status               Show the active workspace and discovered resources
pi-workspace-plugin init [directory]     Create a .pi-workspace starter
pi-workspace-plugin help                 Show help
```

Environment:

- `PI_WORKSPACE_DISABLE=1` — disable workspace resolution for one invocation.
- `PI_WORKSPACE_PI_BIN=/path/to/pi` — choose the Pi executable used by `run`.
- `PI_WORKSPACE_CWD` / `PI_WORKSPACE_AGENT_DIR` — override cwd/agent directory when using the resolver directly.

## MCP server merging

If workspace root `.mcp.json` and/or `.pi-workspace/mcp.json` exist, the resolver merges their `mcpServers` objects (workspace file wins on name conflicts), resolves relative `command`, `cwd`, and path-like `args` against each source file's directory, and writes `.pi-workspace/.runtime/mcp.json`. It is passed to Pi as `--mcp-config` unless the user already supplied `--mcp-config` or `--no-mcp`.

In package-only mode, the extension reads the same files and registers each server with `pi.registerMcpServer()`.

## Explicit CLI args win

Injected resources are skipped when equivalent paths are already passed with `-e/--extension`, `--skill`, `--prompt-template`, or `--theme`. Management commands (`install`, `remove`, `update`, `list`, `config`, `auth`, `mcp`), `--help`, `--version`, `--export`, and `--list-models` bypass workspace injection. `--no-extensions`/`-ne` disables extension injection as expected.

## Security

Workspace manifests and packages can execute code and launch MCP servers. Only use `.pi-workspace` directories from projects you trust. Pi's project trust and package approval mechanisms still apply to packages loaded through Pi.

## Development

```bash
npm test
```

The test suite uses Node's built-in test runner and exercises discovery, nearest-root resolution, resource injection, deduplication, explicit flag precedence, and MCP config merging.

## 中文说明

`pi-workspace-plugin` 让项目可以在根目录集中维护 `.pi-workspace/` 插件工作区：自动加载 nearest ancestor 的 packages、extensions、skills、prompts、themes，并合并 `.mcp.json` 与 `.pi-workspace/mcp.json`。通过 `pi install npm:pi-workspace-plugin` 安装后可用扩展模式；通过 `pi-workspace-plugin run` 或启动器集成可加载工作区内的完整 Pi 扩展/包。
