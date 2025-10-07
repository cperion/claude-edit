#!/usr/bin/env bun

// CLI tool for claude-edit
// Minimal TypeScript CLI skeleton for `claude-edit`
// MVP defaults per SPEC:
// - Bypass all permissions
// - System prompt preset: claude_code
// - No git auto-commit

// NOTE: This requires `@anthropic-ai/claude-agent-sdk` at runtime.
// Run with: echo "plan" | bun run src/cli.ts

import { readFileSync, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { stdin as nodeStdin } from 'node:process';
import { resolve, join } from 'node:path';
import { getAiHelp } from './ai_help';

// Lazy import to avoid type issues if SDK isn't installed yet.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { query } from '@anthropic-ai/claude-agent-sdk';

type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan';

type Args = {
  plan?: string;
  maxTurns?: number;
  timeout?: number;
  cwd?: string;
  model?: string; // allow any model id
  settings?: 'user' | 'project' | 'local' | 'all' | 'none';
  json?: boolean;
  showDiff?: boolean;
  noStream?: boolean;
  permissionMode?: PermissionMode;
  aiHelp?: boolean;
  help?: boolean;
};

function printHelp() {
  const help = `
claude-edit — run edit plans via Claude Agent SDK

Usage:
  echo "your plan" | claude-edit
  or
  claude-edit "your plan"

Options:
      --max-turns <n>       Max agent turns (default: 30)
      --timeout <ms>        Overall timeout in ms
      --cwd <path>          Working directory (default: current)
      --model <m>           Model id (e.g. claude-3-7-sonnet, custom)
      --settings <s>        Settings: user|project|local|all|none (default: project)
      --json                Emit JSON events
      --show-diff           Show diffs (placeholder in MVP)
      --no-stream           Disable real-time streaming (default: streaming enabled)
      --ai-help             Print AI integration help and exit
      --permission-mode <m> default|acceptEdits|bypassPermissions|plan (default: bypassPermissions)
  -h, --help                Show help
`;
  console.log(help);
}

function printAiHelp() {
  console.log(getAiHelp());
}

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--max-turns':
        args.maxTurns = Number(argv[++i]);
        break;
      case '--timeout':
        args.timeout = Number(argv[++i]);
        break;
      case '--cwd':
        args.cwd = argv[++i];
        break;
      case '--model':
        args.model = argv[++i];
        break;
      case '--settings':
        args.settings = argv[++i] as Args['settings'];
        break;
      case '--json':
        args.json = true;
        break;
      case '--show-diff':
        args.showDiff = true;
        break;
      case '--no-stream':
        args.noStream = true;
        break;
      case '--ai-help':
        args.aiHelp = true;
        break;
      case '--permission-mode':
        args.permissionMode = argv[++i] as PermissionMode;
        break;
      case '-h':
      case '--help':
        args.help = true;
        break;
      default:
        rest.push(a);
        break;
    }
  }
  if (rest.length > 0) args.plan = rest.join(' ');
  return args;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of nodeStdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function toSettingSources(s?: Args['settings']): Array<'user' | 'project' | 'local'> {
  switch (s) {
    case 'user':
      return ['user'];
    case 'project':
      return ['project'];
    case 'local':
      return ['local'];
    case 'all':
      return ['user', 'project', 'local'];
    case 'none':
      return [];
    default:
      return ['user'];
  }
}

function logText(enabled: boolean | undefined, ...msg: unknown[]) {
  if (!enabled) return;
  console.log(...msg);
}

// Streaming state interface for real-time message rendering
interface StreamingState {
  currentRole?: 'assistant' | 'user' | 'tool';
  lastAssistantMessageId?: string;
  lastPrintedOffset: number;
  activeToolId?: string;
  isLineOpen: boolean;
  lastAssistantMessage?: string;
}

function createStreamingState(): StreamingState {
  return {
    lastPrintedOffset: 0,
    isLineOpen: false,
    lastAssistantMessage: '',
  };
}


async function runEdit(args: Args) {
  const cwd = resolve(args.cwd ?? process.cwd());
  let plan = args.plan ?? '';

  // If no plan provided as argument, read from stdin
  if (!plan) {
    plan = await readStdin();
  }

  if (!plan) {
    console.error('No plan found. Provide a plan as argument or via stdin.');
    process.exit(1);
  }

  const permissionMode: PermissionMode = args.permissionMode ?? 'bypassPermissions';

  // Load user settings from ~/.claude-edit/settings.json and apply env/api/model
  const homeDir = process.env.HOME || process.env.USERPROFILE || '';
  const userSettingsPath = homeDir ? join(homeDir, '.claude-edit', 'settings.json') : '';
  let userSettings: any = undefined;
  if (userSettingsPath && existsSync(userSettingsPath)) {
    try {
      const raw = readFileSync(userSettingsPath, 'utf8');
      userSettings = JSON.parse(raw);
    } catch (e) {
      console.warn('Warning: failed to parse ~/.claude-edit/settings.json:', (e as Error)?.message ?? e);
    }
  }

  if (userSettings && typeof userSettings === 'object') {
    if (userSettings.env && typeof userSettings.env === 'object') {
      for (const [k, v] of Object.entries(userSettings.env)) {
        try {
          if (typeof v === 'string') process.env[k] = v;
          else if (v != null) process.env[k] = String(v);
        } catch { }
      }
    }
    if (userSettings.apiKey && !process.env.ANTHROPIC_API_KEY) {
      process.env.ANTHROPIC_API_KEY = String(userSettings.apiKey);
    }
    if (userSettings.apiUrl) {
      const url = String(userSettings.apiUrl);
      process.env.ANTHROPIC_API_URL = url;
      if (!process.env.ANTHROPIC_BASE_URL) process.env.ANTHROPIC_BASE_URL = url;
    }
  }

  const options: Record<string, unknown> = {
    cwd,
    maxTurns: args.maxTurns ?? 30,
    model: args.model ?? (userSettings?.model as string | undefined),
    timeout: args.timeout,
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    settingSources: toSettingSources(args.settings),
    permissionMode,
  };

  // Enable partial messages by default, disable only when --no-stream is used
  if (!args.noStream) {
    (options as any).includePartialMessages = true;
  }

  if (args.json) {
    console.log(
      JSON.stringify(
        {
          event: 'start',
          options,
        },
        null,
        2,
      ),
    );
  }

  const q = query({ prompt: plan, options });

  // Collect transcript for AI-friendly summary
  type TranscriptItem =
    | { kind: 'meta'; session_id?: string; model?: string }
    | { kind: 'user'; text: string }
    | { kind: 'assistant'; text: string }
    | { kind: 'tool_use'; id?: string; name?: string; input?: unknown }
    | { kind: 'tool_result'; id?: string; name?: string; output?: unknown }
    | { kind: 'result'; status: 'success' | 'error'; result?: string; num_turns?: number; total_cost_usd?: number; usage?: unknown };

  const transcript: TranscriptItem[] = [];
  const toolNameById = new Map<string, string>();

  function extractTextFromContent(content: any): string[] {
    const texts: string[] = [];
    if (Array.isArray(content)) {
      for (const part of content) {
        if (!part) continue;
        const t = (part as any).type || (part as any).kind;
        if (t === 'text' && typeof (part as any).text === 'string') texts.push((part as any).text);
        else if (t === 'input_text' && typeof (part as any).input_text === 'string') texts.push((part as any).input_text);
      }
    } else if (typeof content === 'string') {
      texts.push(content);
    }
    return texts;
  }

  // Render streaming messages with proper state management
  function renderStreamingMessage(
    message: any,
    state: StreamingState
  ): void {
    const t = message?.type;

    // Handle system/init messages
    if (t === 'system' && message?.subtype === 'init') {
      const session_id = message?.session_id;
      const model = message?.model;
      if (session_id || model) {
        process.stdout.write('Conversation Summary\n');
        if (session_id) process.stdout.write(`session: ${session_id}\n`);
        if (model) process.stdout.write(`model: ${model}\n`);
        process.stdout.write('\n');
      }
      return;
    }

    // Handle assistant/user messages
    if (t === 'assistant' || t === 'user') {
      const role: 'assistant' | 'user' = t === 'assistant' ? 'assistant' : 'user';
      const msg = message?.message;
      const content = msg?.content;

      // Print role label if switching roles
      if (state.currentRole !== role) {
        if (state.isLineOpen) {
          process.stdout.write('\n');
          state.isLineOpen = false;
        }
        process.stdout.write(`${role}:\n`);
        state.currentRole = role;
        state.lastPrintedOffset = 0;
      }

      // Handle partial messages (streaming text)
      if (message?.delta) {
        const delta = message.delta;
        if (typeof delta === 'string') {
          process.stdout.write(delta);
          state.isLineOpen = true;
          return;
        }
      }

      // Handle full content messages
      if (Array.isArray(content)) {
        const textParts: string[] = [];
        for (const part of content) {
          if (!part) continue;
          const p: any = part;
          if (p.type === 'text' && typeof p.text === 'string') {
            const text = p.text.slice(state.lastPrintedOffset);
            if (text) {
              process.stdout.write(text);
              state.isLineOpen = true;
            }
            textParts.push(p.text);
          } else if (p.type === 'tool_use') {
            const id = p.id ?? p.tool_use_id;
            const name = p.name ?? p.tool_name;
            if (id && name) {
              if (state.isLineOpen) {
                process.stdout.write('\n');
                state.isLineOpen = false;
              }
              process.stdout.write(`tool_use: ${name} (${id})\n`);
              state.activeToolId = id;
              state.currentRole = 'tool';
            }
          }
        }
        // Track the complete assistant message for duplicate detection
        if (textParts.length > 0) {
          state.lastAssistantMessage = textParts.join('\n');
        }
      } else {
        const texts = extractTextFromContent(content);
        if (texts.length) {
          const fullText = texts.join('\n');
          const newText = fullText.slice(state.lastPrintedOffset);
          if (newText) {
            process.stdout.write(newText);
            state.isLineOpen = true;
          }
          // Track the complete assistant message for duplicate detection
          state.lastAssistantMessage = fullText;
        }
      }
      return;
    }

    // Handle tool_result messages
    if (t === 'tool_result') {
      const tool_use_id = message?.tool_use_id ?? message?.id;
      const name = tool_use_id && toolNameById.get(String(tool_use_id));

      if (state.isLineOpen) {
        process.stdout.write('\n');
        state.isLineOpen = false;
      }

      if (name && tool_use_id) {
        const summary = summarizeToolResult(name, message?.output ?? message?.content ?? message?.data);
        const summaryText = typeof summary === 'string' ? summary : JSON.stringify(summary);
        process.stdout.write(`tool_result: ${name} (${tool_use_id}) ${summaryText}\n`);
      }
      state.currentRole = undefined;
      return;
    }

    // Handle result messages
    if (t === 'result') {
      const subtype = message?.subtype;
      const status = subtype === 'success' ? 'success' : 'error';

      if (state.isLineOpen) {
        process.stdout.write('\n');
        state.isLineOpen = false;
      }

      process.stdout.write(`\nResult: ${status}`);
      if (message?.num_turns) {
        process.stdout.write(` • turns: ${message.num_turns}`);
      }
      if (message?.total_cost_usd) {
        process.stdout.write(` • cost: $${message.total_cost_usd.toFixed(2)}`);
      }
      process.stdout.write('\n');

      if (message?.result) {
        // Avoid duplicate output if result is identical to last assistant message
        if (message.result !== state.lastAssistantMessage) {
          process.stdout.write(`${message.result}\n`);
        }
      }
      return;
    }
  }

  function collectPaths(obj: any, found: Set<string> = new Set(), depth = 0): Set<string> {
    if (depth > 3) return found;
    if (!obj || typeof obj !== 'object') return found;
    for (const [k, v] of Object.entries(obj)) {
      const key = k.toLowerCase();
      if ((key.includes('path') || key === 'file' || key === 'filename') && typeof v === 'string') {
        found.add(v);
      } else if (Array.isArray(v)) {
        for (const item of v) collectPaths(item, found, depth + 1);
      } else if (v && typeof v === 'object') {
        collectPaths(v, found, depth + 1);
      }
    }
    return found;
  }

  function stringifyTruncated(obj: unknown, limit = 800): string {
    try {
      const s = typeof obj === 'string' ? obj : JSON.stringify(obj);
      if (!s) return '';
      if (s.length <= limit) return s;
      return s.slice(0, limit) + `... [${s.length - limit} more chars]`;
    } catch {
      return '[unprintable]';
    }
  }

  function redactToolInput(name?: string, input?: any): any {
    if (!input) return undefined;
    const n = (name || '').toLowerCase();
    const redactHeavy = n === 'write' || n === 'edit' || n === 'multiedit' || n === 'notebookedit';
    if (redactHeavy) {
      const paths = Array.from(collectPaths(input));
      return { redacted: true, reason: 'large tool input', tool: name, paths };
    }
    // Generic truncation for other tools
    const s = stringifyTruncated(input, 1000);
    return s;
  }

  function summarizeToolResult(name?: string, output?: any): any {
    if (output == null) return undefined;
    const n = (name || '').toLowerCase();

    // Basic string output (avoid spreading strings into char objects)
    if (typeof output === 'string') {
      return stringifyTruncated(output, 600);
    }

    // Bash outputs
    if (n === 'bash' || (output && typeof output === 'object' && ('output' in output || 'exitCode' in output))) {
      const o: any = output;
      const outStr = typeof o.output === 'string' ? o.output : (typeof o.output === 'object' ? stringifyTruncated(o.output, 400) : undefined);
      const result: any = {};
      if (outStr) result.output = outStr.length > 400 ? outStr.slice(0, 400) + `... [${outStr.length - 400} more chars]` : outStr;
      if (typeof o.status === 'string') result.status = o.status;
      if (typeof o.exitCode === 'number') result.exitCode = o.exitCode;
      if (typeof o.killed === 'boolean') result.killed = o.killed;
      return Object.keys(result).length ? result : stringifyTruncated(output, 600);
    }

    // File Write/Edit/MultiEdit
    if (output && typeof output === 'object') {
      const o: any = output;
      if (typeof o.message === 'string' && typeof o.file_path === 'string' && typeof o.bytes_written === 'number') {
        return { message: o.message, file_path: o.file_path, bytes_written: o.bytes_written };
      }
      if (typeof o.message === 'string' && typeof o.file_path === 'string' && typeof o.replacements === 'number') {
        return { message: o.message, file_path: o.file_path, replacements: o.replacements };
      }
      if (typeof o.message === 'string' && typeof o.file_path === 'string' && typeof o.edits_applied === 'number') {
        return { message: o.message, file_path: o.file_path, edits_applied: o.edits_applied };
      }

      // Read outputs
      if (typeof o.content === 'string' && typeof o.total_lines === 'number') {
        const sample = o.content.length > 200 ? o.content.slice(0, 200) + `... [${o.content.length - 200} more chars]` : o.content;
        return { lines_returned: o.lines_returned, total_lines: o.total_lines, content_sample: sample };
      }
      if (typeof o.file_size === 'number' && typeof o.mime_type === 'string' && typeof o.image === 'string') {
        return { mime_type: o.mime_type, file_size: o.file_size, image: '[omitted]' };
      }
      if (Array.isArray(o.pages) && typeof o.total_pages === 'number') {
        return { total_pages: o.total_pages };
      }
      if (Array.isArray(o.cells)) {
        return { cells: o.cells.length };
      }

      // Glob
      if (Array.isArray(o.matches) && typeof o.count === 'number') {
        const head = o.matches.slice(0, 10);
        return { count: o.count, matches: head, more: o.count > head.length ? o.count - head.length : 0 };
      }

      // Grep
      if (Array.isArray(o.matches) && typeof o.total_matches === 'number') {
        const head = o.matches.slice(0, 5).map((m: any) => ({ file: m.file, line_number: m.line_number, line: typeof m.line === 'string' ? (m.line.length > 160 ? m.line.slice(0, 160) + '...' : m.line) : m.line }));
        return { total_matches: o.total_matches, matches: head, more: o.total_matches > head.length ? o.total_matches - head.length : 0 };
      }
      if (Array.isArray(o.files) && typeof o.count === 'number') {
        const head = o.files.slice(0, 10);
        return { count: o.count, files: head, more: o.count > head.length ? o.count - head.length : 0 };
      }
      if (Array.isArray(o.counts) && typeof o.total === 'number') {
        return { total: o.total, files: o.counts.length };
      }

      // NotebookEdit
      if (typeof o.message === 'string' && typeof o.edit_type === 'string') {
        const res: any = { message: o.message, edit_type: o.edit_type };
        if (o.cell_id) res.cell_id = o.cell_id;
        if (typeof o.total_cells === 'number') res.total_cells = o.total_cells;
        return res;
      }

      // WebFetch/WebSearch
      if (typeof o.url === 'string' && typeof o.response === 'string') {
        return { url: o.url, status_code: o.status_code, response_sample: o.response.length > 200 ? o.response.slice(0, 200) + '...' : o.response };
      }
      if (Array.isArray(o.results) && typeof o.total_results === 'number') {
        const top = o.results.slice(0, 3).map((r: any) => ({ title: r.title, url: r.url }));
        return { query: o.query, total_results: o.total_results, top_results: top };
      }

      // Task
      if (typeof o.result === 'string') {
        const sample = o.result.length > 300 ? o.result.slice(0, 300) + '...' : o.result;
        const picked: any = { result: sample };
        if (typeof o.total_cost_usd === 'number') picked.total_cost_usd = o.total_cost_usd;
        if (typeof o.duration_ms === 'number') picked.duration_ms = o.duration_ms;
        return picked;
      }

      // KillBash, TodoWrite, ExitPlanMode, MCP resources
      if (typeof o.message === 'string' && typeof o.shell_id === 'string') {
        return { message: o.message, shell_id: o.shell_id };
      }
      if (typeof o.message === 'string' && o.stats && typeof o.stats === 'object') {
        return { message: o.message, stats: o.stats };
      }
      if (typeof o.message === 'string' && typeof o.approved !== 'undefined') {
        return { message: o.message, approved: o.approved };
      }
      if (Array.isArray(o.resources)) {
        const head = o.resources.slice(0, 3).map((r: any) => ({ uri: r.uri, name: r.name }));
        return { resources_count: o.resources.length, resources: head };
      }
    }

    // Fallback: truncated JSON string
    return stringifyTruncated(output, 600);
  }

  function renderSummary(items: TranscriptItem[]): string {
    let out: string[] = [];
    const meta = items.find((i) => i.kind === 'meta') as any;
    out.push('Conversation Summary');
    if (meta) {
      if (meta.session_id) out.push(`session: ${meta.session_id}`);
      if (meta.model) out.push(`model: ${meta.model}`);
    }
    out.push('');
    let idx = 1;
    for (const it of items) {
      switch (it.kind) {
        case 'user':
          out.push(`[${idx++}] user:`);
          out.push(it.text.trim());
          break;
        case 'assistant':
          out.push(`[${idx++}] assistant:`);
          out.push(it.text.trim());
          break;
        case 'tool_use': {
          const name = it.name ?? 'Tool';
          const id = it.id ? ` (${it.id})` : '';
          out.push(`[${idx++}] tool_use: ${name}${id}`);
          const redacted = redactToolInput(it.name, it.input);
          if (typeof redacted === 'string') out.push(redacted);
          else out.push(JSON.stringify(redacted));
          break;
        }
        case 'tool_result': {
          const name = it.name ?? 'Tool';
          const id = it.id ? ` (${it.id})` : '';
          out.push(`[${idx++}] tool_result: ${name}${id}`);
          const summary = summarizeToolResult(it.name, it.output);
          if (typeof summary === 'string') out.push(summary);
          else out.push(JSON.stringify(summary));
          break;
        }
        case 'result': {
          out.push(`[${idx++}] result: ${it.status}`);
          if (it.result) out.push(it.result);
          // Intentionally omit JSON usage/cost block for cleaner AI consumption
          break;
        }
        case 'meta':
          // printed above
          break;
      }
    }
    return out.join('\n');
  }

  try {
    // Initialize streaming state unless --no-stream is used
    const streamingState = args.noStream ? null : createStreamingState();

    for await (const message of q) {
      // Handle streaming mode (enabled by default)
      if (!args.noStream && streamingState) {
        renderStreamingMessage(message, streamingState);
      }

      if (args.json) {
        console.log(JSON.stringify({ event: 'message', data: message }));
        continue;
      }

      const t = (message as any)?.type;
      if (t === 'system' && (message as any)?.subtype === 'init') {
        const session_id = (message as any)?.session_id;
        const model = (message as any)?.model;
        transcript.push({ kind: 'meta', session_id, model });
        continue;
      }
      if (t === 'assistant' || t === 'user') {
        const msg = (message as any)?.message;
        const content = msg?.content;
        const role: 'assistant' | 'user' = t === 'assistant' ? 'assistant' : 'user';
        if (Array.isArray(content)) {
          for (const part of content) {
            if (!part) continue;
            const p: any = part;
            if (p.type === 'text' && typeof p.text === 'string') {
              transcript.push({ kind: role, text: p.text });
            } else if (p.type === 'input_text' && typeof p.input_text === 'string') {
              transcript.push({ kind: role, text: p.input_text });
            } else if (p.type === 'tool_use') {
              const id = p.id ?? p.tool_use_id;
              const name = p.name ?? p.tool_name;
              if (id && name) toolNameById.set(String(id), String(name));
              transcript.push({ kind: 'tool_use', id, name, input: p.input ?? p.tool_input });
            } else if (p.type === 'tool_result') {
              const id = p.tool_use_id ?? p.id;
              const name = (id && toolNameById.get(String(id))) || p.name || p.tool_name;
              const output = p.output ?? p.content ?? p.data ?? p.result ?? p;
              transcript.push({ kind: 'tool_result', id, name, output });
            }
          }
        } else {
          const texts = extractTextFromContent(content);
          if (texts.length) transcript.push({ kind: role, text: texts.join('\n') });
        }
        continue;
      }
      if (t === 'result') {
        const subtype = (message as any)?.subtype;
        const status = subtype === 'success' ? 'success' : 'error';
        transcript.push({
          kind: 'result',
          status,
          result: (message as any)?.result,
          num_turns: (message as any)?.num_turns,
          total_cost_usd: (message as any)?.total_cost_usd,
          usage: (message as any)?.usage,
        });
        continue;
      }
      // Ignore other system/stream events in default output
    }

    if (args.json) {
      console.log(JSON.stringify({ event: 'end' }));
    } else if (args.noStream) {
      // Only show summary when --no-stream is used
      const summary = renderSummary(transcript);
      console.log(summary);
    }
  } catch (err: any) {
    if (args.json) {
      console.log(JSON.stringify({ event: 'error', error: String(err?.message ?? err) }));
    } else {
      console.error('Run failed:', err?.message ?? err);
      if (args.noStream) {
        // Only show summary when --no-stream is used
        try {
          const summary = renderSummary(transcript);
          if (summary) console.log(summary);
        } catch { }
      }
    }
    process.exit(2);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);

  if (args.help) {
    printHelp();
    process.exit(0);
  }

  if (args.aiHelp) {
    printAiHelp();
    process.exit(0);
  }

  await runEdit(args);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
