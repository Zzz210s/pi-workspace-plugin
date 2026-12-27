---
name: pi-workspace
description: Use when working in a project that has a `.pi-workspace/workspace.json` directory, or when asked how workspace-scoped Pi plugins, skills, prompts, themes, packages, and MCP servers are laid out. Explains the layout and discovery order.
---

# Pi Workspace

A Pi workspace is a project directory (or its parent) containing:

```
<root>/
  .pi-workspace/
    workspace.json        # optional marker/manifest; presence of this file selects the root
    packages/             # auto-discovered Pi packages or single extension files
    extensions/           # workspace-local extension files/directories
    skills/               # skill directories containing SKILL.md, or standalone .md skills
    prompts/              # prompt template .md files
    themes/               # theme .json files
    mcp.json              # workspace MCP servers (merged with root .mcp.json)
```

The nearest ancestor containing `.pi-workspace/workspace.json` wins when starting Pi from a subdirectory.

`workspace.json` supports:
- `autoDiscover` (default `true`): scan `.pi-workspace/packages/` for packages or single extension files.
- `packagesDir`: override the default `packages` directory name (relative to `.pi-workspace/`).
- `packages`: explicit package paths (relative to the workspace root first, then `.pi-workspace/`); an extension file or a package directory is accepted.
- `mcp` (`false` disables MCP merging): merge root `.mcp.json` and `.pi-workspace/mcp.json` into `.pi-workspace/.runtime/mcp.json`.

Resources are injected into Pi before it starts. Explicit CLI flags (`-e`, `--skill`, `--prompt-template`, `--theme`, `--mcp-config`) take priority; management commands (`install`, `remove`, `update`, `list`, `config`, `auth`, `mcp`) and `--help`/`--version` bypass workspace injection.

When describing workspace setup to a user, prefer adding reusable plugins under `.pi-workspace/packages/<name>/` rather than editing global Pi settings.
