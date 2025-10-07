# claude-edit — AI Integration Guide

Purpose: Enable an AI to reliably drive coding-heavy tasks by invoking `claude-edit` with clear, fully-specified plans (including 400+ lines if needed). This guide describes inputs, outputs, behaviors, and best practices for robust automation.

## What `claude-edit` Does

- Streams a Claude Code agent that can read, search, edit, and write files, run Bash, and use other project tools.
- You provide a single “plan” prompt. The agent executes it autonomously within permissions and time limits.
- Default system prompt: `claude_code`. Default permission mode: `bypassPermissions` (all tools enabled).

## Invocation Summary

- Command: `claude-edit [plan]`
- Alternatives:
  - `-f, --file <path>` to read plan from a file
  - `--stdin` to read plan from STDIN
- Key flags:
  - `--model <id>` set model (any string; e.g., `claude-3-7-sonnet-20250219`)
  - `--cwd <path>` set working directory
  - `--timeout <ms>` total session timeout
  - `--max-turns <n>` cap agent turns (default 30)
  - `--permission-mode <default|acceptEdits|bypassPermissions|plan>` default: `bypassPermissions`
  - `--json` output raw JSON events instead of the summary
  - `--settings <user|project|local|all|none>` default: `project`
  - `--ai-help` print this guide

## Environment & Auth

User-level settings file: `~/.claude-edit/settings.json`

```json
{
  "apiUrl": "https://your-proxy-or-endpoint",
  "apiKey": "sk-...",
  "model": "claude-3-7-sonnet-20250219",
  "env": {
    "HTTP_PROXY": "http://proxy:8080",
    "ANTHROPIC_MODEL": "claude-3-7-sonnet-20250219"
  }
}
```

- `apiUrl` sets `ANTHROPIC_API_URL` (and `ANTHROPIC_BASE_URL` if unset)
- `apiKey` sets `ANTHROPIC_API_KEY` (unless already set in the shell)
- `model` is used if `--model` is not provided
- `env` entries are exported into `process.env`

## Output Formats

Two modes:

1) Default human-readable “Conversation Summary”
   - Header with `session` and `model`
   - Numbered entries for each item in chronological order:
     - `user:` and `assistant:` contain text content only
     - `tool_use: <Name> (<id>)` lists tool calls
       - Large tool inputs (Write/Edit/MultiEdit/NotebookEdit) are redacted with `{ redacted: true, tool, paths }`
     - `tool_result: <Name> (<id>)` shows compact summaries
       - Bash: output (truncated), exitCode/status
       - Write/Edit/MultiEdit: `{message, file_path, bytes_written|replacements|edits_applied}`
       - Read: `{lines_returned, total_lines, content_sample}` or type-specific counts
       - Glob/Grep: counts + head subset only
       - NotebookEdit/WebFetch/WebSearch/Task/TodoWrite/etc.: small, meaningful fields
     - `result: success|error` followed by the final text only (usage/cost omitted)

2) `--json`
   - Raw JSON events (SDK message union) useful for programmatic ingestion
   - Use this if you need complete fidelity instead of summaries

## Plan Authoring for Coding-Heavy Tasks

`claude-edit` accepts long, detailed plans (400+ lines is fine). Write explicit, unambiguous instructions. Include:

1) Title & Objectives
- Short title and concrete goals

2) Context Intake (optional but recommended)
- Describe relevant code areas or patterns
- If unsure, specify discovery steps (Glob/Grep and Read tools)

3) Constraints & Conventions
- Language/runtime versions, style guides, lint rules
- Public API compatibility guarantees
- Performance/footprint boundaries

4) Implementation Steps (authoritative)
- Enumerate ordered steps the agent must perform
- Reference exact relative file paths
- Specify precise edits (e.g., “replace X with Y”, “insert block after line N”, “create file with content”)—the agent will choose the best edit tool (Edit/MultiEdit/Write)
- For wide refactors, include rename maps and module movement plans
- Mention any Bash commands to run (build/test/lint) with timeouts

5) Validation & Acceptance
- Tests to run or assertions to verify
- Files to open and sanity-check
- Edge cases to confirm

6) Rollback/Fallback (optional)
- If a step fails, how to proceed or stop

7) Output Expectations
- Ask the agent to summarize changes by file and status

Example skeleton:

```
Refactor: Extract HTTP client and add retries

Objectives:
- Centralize HTTP calls in `src/lib/httpClient.ts`
- Add exponential backoff with jitter; default 3 retries
- Remove duplicate fetch wrappers; keep public API stable

Constraints:
- TypeScript strict mode; no any
- No breaking changes to exported functions from `src/api/*`

Implementation Steps:
1) Create `src/lib/httpClient.ts` exporting `request(opts)` with:
   - method, url, headers, body, timeout
   - retry policy (base: 200ms, factor: 2, max: 3, jitter)
   - transparent JSON encode/decode
2) Update modules:
   - `src/api/users.ts`: replace direct fetch with httpClient.request
   - `src/api/orders.ts`: same as above; preserve error mapping
3) Remove obsolete util `src/utils/fetchWrapper.ts` and update imports
4) Add unit tests under `test/httpClient.test.ts` covering timeouts & retries
5) Run `bun test` and fix failing cases

Validation:
- All tests pass
- New file has doc comment and examples

Output:
- Summarize changed files and key logic
```

## Tools Overview (Agent-Inferred)

- File tools: `Read`, `Write`, `Edit`, `MultiEdit`, `Glob`, `Grep`, `NotebookEdit`
- Shell: `Bash`, `BashOutput`, `KillBash`
- Web: `WebFetch`, `WebSearch`
- Tasks/Todos: `Task`, `TodoWrite`, `ExitPlanMode`
- MCP: `ListMcpResources`, `ReadMcpResource` (if configured)

Default permission mode: `bypassPermissions` (no prompts). In long-running tasks, consider higher `--timeout`.

## Best Practices for Large Refactors

- Favor precise instructions over vague goals
- Reference exact paths and describe edits unambiguously
- For repeated edits, provide a map or patterns to apply
- Use `Grep/Glob` discovery before broad changes
- Sequence: discover → small edits → run tests → iterate
- Raise `--timeout` for big jobs; increase `--max-turns` if needed

## Known Redactions & Truncation

- tool_use inputs for Write/Edit/MultiEdit/NotebookEdit are redacted; paths are shown
- Bash/Read output is truncated for readability
- Final usage/cost JSON is omitted in the summary
- Use `--json` if complete fidelity is required

## Example Invocations

```
# Inline plan (short)
claude-edit "Refactor X using httpClient; update Y and tests"

# Plan from file (recommended for long instructions)
claude-edit -f plan.md --timeout 300000 --model claude-3-7-sonnet-20250219

# Stream JSON events (for a supervising tool)
claude-edit -f plan.md --json > transcript.jsonl
```

## Failure Handling

- If the summary ends with `result: error`, inspect prior tool results for the failing step
- Increase `--timeout` if the agent times out
- Consider splitting very large plans into phases

## Version

- CLI: claude-edit (this repository)
- SDK: `@anthropic-ai/claude-agent-sdk` (referenced in docs under `agent-sdk-docs/`)

