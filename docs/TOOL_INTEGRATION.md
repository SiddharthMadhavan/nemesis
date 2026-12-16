# Tool integration notes

## Phase 2 hosted SonarQube

Follow the [December 16 maintainer correction](https://github.com/tirioncode/tirion/discussions/4), not the earlier per-run `--mcp-config` example. Interactive sign-in is not an unattended credential. Merge the following into **User** settings (`tirion storage paths` → home → `config/user-settings.toml`), appending to existing arrays and tables, not duplicating them. This example targets the EU endpoint. Supply a minimally privileged user token through `SONARQUBE_TOKEN` from an external secret store. Never write it into TOML, logs, model input or the repository.

```toml
[permissions]
allow = [
  "MCP(mcp__sonarqube_ci__get_project_quality_gate_status)",
  "MCP(mcp__sonarqube_ci__search_sonar_issues_in_projects)",
]

[mcp.servers.sonarqube_ci]
transport = "http"
url = "https://api.sonarcloud.io/mcp"
bearer_token_env_var = "SONARQUBE_TOKEN"
http_headers = { SONARQUBE_ORG = "siddharthmadhavan" }
enabled_tools = ["get_project_quality_gate_status", "search_sonar_issues_in_projects"]
required = false
```

The server is optional globally so that its absence does not disable unrelated, deliberately token-free workers. Unlike the discussion's globally required example, the advisory path fails closed locally: a missing binding, CLI failure, degraded server, missing successful tool counts or malformed reply cannot authorize follow-up. Counts do not prove which distinct calls ran or that model advice is correct. A bounded list of rule IDs, relative source paths and lines may guide **one** subsequent tool-free Blue proposal after an independently failed PR gate. Only REST evidence can approve it.

```powershell
tirion config validate --strict
tirion permissions check mcp --target mcp__sonarqube_ci__get_project_quality_gate_status
tirion permissions check mcp --target mcp__sonarqube_ci__search_sonar_issues_in_projects
```

Both must resolve to User `allow`. `--deny-tool '*'` wins over allow, so Red and all source-bearing repair calls keep it; only the separate advisory invocation replaces it with exactly two `--allow-tool` filters. All use `--prompt-permission-mode fail-on-ask`, no blanket approval or network flag, no subagents and no memory saving. Never enable issue or hotspot mutations. The trusted launcher forwards the MCP binding only to the advisory process. GitHub OIDC authenticates the scanner, not MCP or the independent REST client. See [candidate analysis](CANDIDATE_ANALYSIS.md).

## Local evidence

Omega 1.4.2: checked package exports, runtime imports, `dist/durable-task.d.ts`, `sqlite.d.ts`, `models.js` and `omega auth --help`. The durable APIs are **core** exports, not exports of the smaller SDK entry point. Activity handlers return `{result}` and receive `priorResults`; reusing task and epoch IDs replays successful activities. The generated `omega.agent.json` remains the portable scaffold spec, not a claim that Echo repairs software.

OpenAI authentication: `omega auth status` reported an OpenAI OAuth login for this machine. That is a CLI credential, **not automatically consumed** by the installed SDK's normal model-string path. `omega-sdk/dist/index.d.ts` re-exports the core app factory; `omega-core/dist/models.js` lines 5583–5590 and 5633–5649 resolve the OpenAI vendor through explicit `apiKey` or environment, not the CLI login store. A slash-only model string defaults to the `openai` vendor, so constructing a provider for `openai/codex/...` does not prove OAuth worked. `createProviderFromModel('openai_codex:gpt-5')` rejects the vendor. Core has Codex transport support and the **Omega CLI** offers `omega auth login --openai --oauth` and `--reuse` for a local CLI login. Neither constitutes a supported import of Tirion's protected ChatGPT session into the SDK. The standard `openai:<model>` route uses `OPENAI_API_KEY`; other SDK options include Anthropic with `ANTHROPIC_API_KEY` and an explicitly configured OpenAI-compatible endpoint. Never extract or repurpose subscription tokens. Phase 1 can instead call models via Tirion profiles inside Omega activities, without requiring an Omega API key. Development settings are not rewritten.

Tirion 0.5.0.983+a793bae22837: bundled `automate/headless.md`, `headless-details.md`, `headless-internals.md` and CLI help describe `--prompt -`, `--format result-json`, `--output-schema`, `structured_output`, `--deny-tool '*'`, timeout and exit codes. Only structured data crosses into the verifier. CLI installation and operator-level settings must be trusted. No Vortex required.

## Official examples consulted

The [Omega cookbook](https://github.com/future-agi/omega/blob/main/examples/cookbook/README.md) and tagged examples inform the design; actual signatures come from the installed packages.

- [39](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/39-crash-safe-workflow/index.mjs): save progress and count effects after a crash. Here use durable task activities rather than graph supersteps.
- [41](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/41-nightly-scheduled-agent/index.mjs): distinguish due epochs from already queued work. Scheduling is deferred.
- [45](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/45-triage-handoff-desk/index.mjs): gate handoffs; Blue receives only reproduced failures.
- [46](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/46-planner-solver-verifier-team/index.mjs): sequence specialists. Use executable verification instead of a model's vote.
- [52](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/52-supervise-cli-subagents/index.mjs): constrain worker environment and record delivery outcomes. Never redeliver an ambiguous model submission automatically.

SonarQube Cloud: [analysis lookup](https://api-docs.sonarsource.com/content/cloud/v1/openapi/apiproject_analyses/api_project_analyses_search) and [quality gate by analysis ID](https://api-docs.sonarsource.com/content/cloud/v1/openapi/apiqualitygates/api_qualitygates_project_status). Do not use a project's latest green status as evidence for an unrelated patch. The existing GitHub OIDC job remains separate and unchanged.
