# Changelog

## [0.1.0] - 2026-12-27

- Initial release.
- Discover `.pi-workspace/workspace.json` from the nearest ancestor of the current directory.
- Load workspace packages, extensions, skills, prompt templates, themes, and merged MCP config into Pi.
- Provide a Pi extension that contributes workspace resources and registers workspace MCP servers when Pi is launched without the wrapper/launcher.
- Provide `pi-workspace-plugin` CLI (`run`, `resolve`, `status`, `init`).
