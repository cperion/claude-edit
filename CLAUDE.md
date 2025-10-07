# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

`claude-edit` is a CLI wrapper around the Claude Agent SDK that enables running autonomous edit plans. It streams a Claude Code agent that can read, search, edit files, run bash commands, and use other tools to execute complex coding tasks from a single prompt.

**Key characteristics:**
- TypeScript codebase using Bun runtime
- Wraps `@anthropic-ai/claude-agent-sdk` for agent orchestration
- Default system prompt: `claude_code`
- Default permission mode: `bypassPermissions` (no approval prompts)
- Supports detailed plans (400+ lines) for complex refactoring tasks

## Core Commands

### Development
```bash
# Run the CLI directly
bun run src/cli.ts [plan]

# Watch mode during development
bun run dev

# View AI integration help
bun run ai-help
```

### Using claude-edit
```bash
# Basic usage
bun run src/cli.ts "your plan here"

# From file (recommended for long plans)
bun run src/cli.ts -f plan.md

# From stdin
echo "plan" | bun run src/cli.ts --stdin

# Common flags
bun run src/cli.ts -f plan.md \
  --model claude-3-7-sonnet-20250219 \
  --timeout 300000 \
  --max-turns 50 \
  --permission-mode bypassPermissions \
  --json
```

## Architecture

### Entry Points
- `bin/claude-edit.ts` - Thin wrapper executable that imports `src/cli.ts`
- `src/cli.ts` - Main CLI implementation (~570 lines)
- `src/ai_help.ts` - Embedded help content (base64-encoded markdown)

### Main Flow (src/cli.ts)

1. **Argument Parsing** (`parseArgs`): Command-line args → `Args` object
2. **Settings Loading**: Reads `~/.claude-edit/settings.json` for API configuration
   - Sets `ANTHROPIC_API_KEY`, `ANTHROPIC_API_URL`, `ANTHROPIC_BASE_URL`
   - Applies custom env vars from `settings.env`
   - Falls back to CLI flags or defaults
3. **Agent Invocation**: Calls `query()` from SDK with:
   - `prompt` (the plan)
   - `options`: cwd, maxTurns, model, timeout, systemPrompt, settingSources, permissionMode
4. **Event Streaming**: Processes SDK message stream
   - Builds transcript of user/assistant messages, tool_use, tool_result
   - Tracks tool names by ID for result attribution
5. **Output Rendering**:
   - **JSON mode** (`--json`): Raw SDK events as JSON lines
   - **Default mode**: Human-readable "Conversation Summary" with redactions and truncations

### Output Summarization Strategy

The CLI implements aggressive summarization for readability:
- **Tool inputs**: Large inputs (Write/Edit/MultiEdit/NotebookEdit) are redacted; only paths shown
- **Tool outputs**: Context-aware summaries per tool type:
  - Bash: output (truncated), exitCode, status
  - File edits: message, file_path, bytes_written/replacements/edits_applied
  - Read: lines_returned, total_lines, content_sample
  - Glob/Grep: counts + first 5-10 items only
  - Task/WebFetch/WebSearch: minimal fields, truncated responses
- **Final result**: Shows success/error status and final text only (usage/cost omitted)

### Key Functions
- `redactToolInput(name, input)` - Redacts large tool inputs for Write/Edit operations
- `summarizeToolResult(name, output)` - Creates compact summaries per tool type
- `renderSummary(transcript)` - Formats numbered chronological conversation
- `extractTextFromContent(content)` - Extracts text from SDK message content arrays
- `collectPaths(obj)` - Recursively finds file paths in tool inputs

## Settings Configuration

User-level settings: `~/.claude-edit/settings.json`

```json
{
  "apiUrl": "https://api.example.com/v1",
  "apiKey": "sk-...",
  "model": "claude-3-7-sonnet-20250219",
  "env": {
    "HTTP_PROXY": "http://proxy:8080",
    "ANTHROPIC_MODEL": "claude-3-7-sonnet-20250219"
  }
}
```

Project-level settings: `.claude/settings.json` (loaded via SDK's settingSources)

## Plan Authoring Guidelines

See `AI_HELP.md` for comprehensive guidance. Key points:

1. **Structure**: Title, objectives, context, constraints, ordered steps, validation, output expectations
2. **Precision**: Reference exact file paths, specify precise edits ("replace X with Y", "insert after line N")
3. **Discovery**: Use Glob/Grep for exploration before broad changes
4. **Validation**: Include test commands and acceptance criteria
5. **Sequencing**: discovery → small edits → run tests → iterate

## Permission Modes

- `default` - Prompt for all tool uses
- `acceptEdits` - Auto-approve edits, prompt for bash/web
- `bypassPermissions` - **Default**, no prompts
- `plan` - Plan mode (interactive approval)

## Development Notes

- **Runtime**: Bun (not Node.js)
- **TypeScript**: Strict mode, ESNext modules, NodeNext resolution
- **No tests**: This is an MVP wrapper with minimal test infrastructure
- **Error handling**: Process exits with code 1 on parse errors, code 2 on execution failures
- **Transcript collection**: All messages are collected into a `transcript` array for final summary rendering

## SDK Integration

The project depends on `@anthropic-ai/claude-agent-sdk` which provides:
- `query({ prompt, options })` - Main agent invocation function
- Message streaming interface
- Tool definitions (Read, Write, Edit, Bash, Grep, Glob, Task, etc.)
- Permission handling and settings management

See `agent-sdk-docs/` directory for detailed SDK documentation:
- `overview.md` - SDK concepts
- `typescript.md` - TypeScript API
- `permissions.md` - Permission system
- `sessions.md` - Session management
- `todo-tracking.md` - TodoWrite tool
- `slash-commands.md` - Custom commands

## Extending the CLI

To add new flags or behavior:
1. Update `Args` type in `cli.ts`
2. Add parsing logic in `parseArgs()`
3. Update `printHelp()` with new flag documentation
4. Apply flag in `runEdit()` when building `options` for SDK query
5. Update `AI_HELP.md` if the flag affects plan authoring
