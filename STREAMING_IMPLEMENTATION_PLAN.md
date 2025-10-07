# Real-Time Streaming Implementation Plan

## Overview

This document outlines a comprehensive plan to implement real-time streaming for the `claude-edit` CLI tool, enabling messages to be displayed to users as they arrive instead of buffering everything until completion.

## Current State Analysis

### Current Architecture
- **SDK Integration**: Uses `@anthropic-ai/claude-agent-sdk` with `query()` function returning `AsyncGenerator<SDKMessage>`
- **Message Flow**: All messages are collected into a `transcript` array during the for-await loop (`src/cli.ts:469-526`)
- **Output Rendering**: Only after stream completion, the entire transcript is rendered via `renderSummary()` (`src/cli.ts:531-532`)
- **JSON Mode**: Already streams raw messages as they arrive (`src/cli.ts:471`)

### Problem Statement
- Poor user experience for long-running plans due to lack of real-time feedback
- Users must wait for entire completion to see any progress
- No visibility into tool execution or assistant responses during operation

## Implementation Strategy

### 1. Core Architecture

#### Opt-In Flag Design
- Add `--stream` flag to enable real-time streaming mode
- Default behavior remains unchanged for backward compatibility
- When `--stream` is enabled, messages render immediately while still collecting transcript metadata

#### Integration Points
- **Flag Parsing**: Add `--stream` to `parseArgs()` and `printHelp()` (`src/cli.ts:24-78, 41-62`)
- **SDK Options**: Set `includePartialMessages: true` when streaming is enabled (`src/cli.ts:213-224`)
- **Main Loop**: Branch inside `for await (const message of q)` to handle streaming vs. accumulation (`src/cli.ts:469-536`)

### 2. Message Handling Strategy

#### State Management
Create a streaming renderer with state to track:
- Current role section (assistant/user/tool)
- Last assistant message ID and printed offset to avoid duplication
- Active tool ID/name mapping (reuse existing `toolNameById`)
- Whether a line is currently open for incremental writing

#### Message Type Handling

**Assistant/User Messages:**
- Stream text incrementally using `process.stdout.write()`
- Track last printed length per message ID to avoid re-printing full partial payloads
- Print role label once, then stream content beneath it

**Tool Use Events:**
- Print concise `"tool_use: <name> (<id>) …"` when tool begins
- Print short `"tool_result: <name> (<id>) status/summary"` when tool finishes
- Reuse existing `toolNameById` mapping (`src/cli.ts:483-535`)

**Tool Result Payloads:**
- Truncate aggressively by default following existing `summarizeToolResult()` rules
- Consider `--stream-tools` flag for opting into full tool output live

**System Messages:**
- Render one-liner header with session ID/model immediately when streaming
- Surface initialization info early (`src/cli.ts:476-485`)

**Result Messages:**
- Print compact footer with status, turns, cost, usage when result arrives (`src/cli.ts:513-525`)

### 3. Technical Implementation

#### New Functions to Add

```typescript
interface StreamingState {
  currentRole?: 'assistant' | 'user' | 'tool';
  lastAssistantMessageId?: string;
  lastPrintedOffset: number;
  activeToolId?: string;
  isLineOpen: boolean;
}

function renderStreamingMessage(
  message: SDKMessage,
  state: StreamingState,
  args: Args
): void;

function handlePartialMessage(
  message: SDKPartialAssistantMessage,
  state: StreamingState
): void;
```

#### Core Rendering Logic
- Use `process.stdout.write()` for incremental text to avoid extra flushes
- Continue populating `transcript` array for potential final summary
- Implement throttling for partial text writes (30-60ms batching)
- Maintain per-message state to print only deltas

#### Loop Modifications
The main for-await loop will branch based on streaming flag:

```typescript
for await (const message of q) {
  if (args.stream) {
    renderStreamingMessage(message, streamingState, args);
  }

  // Always collect transcript for metadata
  // ... existing transcript collection logic

  if (args.json) {
    console.log(JSON.stringify({ event: 'message', data: message }));
    continue;
  }
  // ... rest of existing logic
}
```

### 4. Edge Cases and Error Handling

#### Partial Message Duplication
- SDK partials may deliver repeated content
- Maintain per-message state (ID + lastPrintedOffset) to print only the delta
- Guard for both array parts and top-level `message.content` schema variations

#### Interleaving Issues
- Ensure proper line breaks before switching roles or emitting tool events
- Avoid TTY jumble when messages arrive rapidly
- Handle race conditions when assistant text streams before tool starts

#### Error Handling Mid-Stream
- On exception, ensure newline flush
- Print "Run failed: ..." message with compact footer if available
- Maintain graceful degradation

#### Mode Interactions
- **JSON Mode**: Already streams raw messages; `--stream` should just enable partials in JSON stream
- **Quiet Mode**: Suppress banners and metadata, but not actual streamed content
- **Combined Flags**: If both `--json` and `--stream` are set, prefer JSON behavior with partials enabled

### 5. Performance Optimizations

#### Throttling Strategy
- Batch partial text writes within 30-60ms windows to reduce overhead
- Prevent flicker on very chatty partial streams
- Use `process.stdout.write()` for efficient incremental output

#### Memory Management
- Avoid expensive stringification in hot path
- Only JSON.stringify large tool payloads when necessary and truncated
- Keep truncation limits modest (400-800 chars per message update)

#### Output Truncation
- Follow existing `summarizeToolResult()` rules for tool output
- Prevent TTY floods from large outputs
- Consider optional `--stream-tools` flag for full output

### 6. User Experience Design

#### Visual Formatting
- Minimal, consistent labels:
  - `"assistant:"` line once, then stream text beneath
  - `"tool_use: <name> (<id>)"` and `"tool_result: <name> (<id>) …"`
- Optional TTY-only coloring (avoid external dependencies)
- Plain text fallback for maximum compatibility

#### Optional Enhancements
- `--stream-tools`: Live full tool output instead of summaries
- `--no-summary`: Suppress post-run block for purely live experience
- `--stream-rate <ms>`: Custom throttling interval for partial updates

#### Footer Design
- Compact result footer: `"Result: success | error • turns: N • cost: $X.XX"`
- Show status, turns, cost, usage information at completion
- Maintain consistency with existing output style

### 7. JSON Mode Integration

#### Current Behavior
- JSON mode already streams each message as it arrives (`src/cli.ts:471`)
- Raw SDK events are emitted as JSON lines

#### Enhanced Behavior
- When `--json` and `--stream` are both set, enable `includePartialMessages: true`
- JSON consumers will receive partial message events
- Maintain backward compatibility for existing JSON consumers

#### Event Flow
```json
{"event": "start", "options": {...}}
{"event": "message", "data": {...}}           // Existing messages
{"event": "message", "data": {...}}           // Partial messages (new)
{"event": "end"}
```

### 8. Implementation Phases

#### Phase 1: Core Streaming Infrastructure
1. Add `--stream` flag to argument parsing
2. Implement `StreamingState` interface and tracking
3. Create `renderStreamingMessage()` function
4. Modify main loop to branch on streaming mode
5. Enable `includePartialMessages` in SDK options

#### Phase 2: Message Type Handling
1. Implement assistant/user message streaming
2. Add tool use start/end event rendering
3. Handle partial message deduplication
4. Add system/init message rendering
5. Implement result footer display

#### Phase 3: Polish and Optimization
1. Add throttling for partial updates
2. Implement proper error handling
3. Add optional enhancement flags (`--stream-tools`, `--no-summary`)
4. Optimize performance and memory usage
5. Handle edge cases and interleaving

#### Phase 4: JSON Mode Enhancement
1. Enable partial messages in JSON mode
2. Ensure proper JSON event flow
3. Test JSON consumer compatibility
4. Document JSON streaming behavior

### 9. Validation Strategy

#### Manual Testing
- Run long-running plan with tool usage and assistant writes
- Verify text appears live and tool events are readable
- Confirm footer shows at completion with proper information

#### JSON Mode Testing
- Run with `--json --stream` flags
- Confirm partial message events appear in JSON stream
- Verify `{event: "end"}` prints at completion
- Test backward compatibility with existing JSON consumers

#### Regression Testing
- Run without `--stream` flag and confirm output matches current behavior exactly
- Test all existing functionality remains unchanged
- Verify performance impact is minimal when streaming is disabled

#### Edge Case Testing
- Test with very large tool outputs
- Verify proper handling of rapid message interleaving
- Test error conditions and graceful degradation
- Verify behavior on different terminal types (including Windows)

### 10. Code Integration Points

#### Files to Modify
- **`src/cli.ts`**: Main implementation file
  - `Args` type: Add `stream?: boolean`
  - `parseArgs()`: Add flag parsing logic
  - `printHelp()`: Add help text for `--stream`
  - `runEdit()`: Add streaming options and loop modifications
  - New functions: `renderStreamingMessage()`, `handlePartialMessage()`

#### Key Line References
- Flag parsing: `src/cli.ts:24-78, 41-62`
- Options building: `src/cli.ts:213-224`
- Main message loop: `src/cli.ts:469-536`
- JSON output: `src/cli.ts:471`
- Transcript collection: `src/cli.ts:236-244`
- Summary rendering: `src/cli.ts:531-532`

#### Dependencies
- No external dependencies required
- Uses existing Node.js/Bun APIs (`process.stdout.write`)
- Leverages existing SDK capabilities (`includePartialMessages`)
- Maintains compatibility with current tooling and workflows

### 11. Success Metrics

#### User Experience Improvements
- Immediate feedback on plan execution start
- Real-time visibility into assistant responses
- Live progress indication for tool execution
- Reduced perceived wait times for long-running operations

#### Technical Performance
- Minimal overhead when streaming is disabled
- Efficient memory usage during streaming
- Smooth rendering without flicker or jank
- Graceful handling of rapid message streams

#### Backward Compatibility
- Existing behavior unchanged when `--stream` not used
- JSON mode remains compatible with existing consumers
- All existing CLI flags and functionality preserved
- No breaking changes to existing workflows

## Conclusion

This implementation plan provides a comprehensive approach to adding real-time streaming capabilities to `claude-edit` while maintaining backward compatibility and following best practices for CLI tool design. The phased approach allows for incremental development and testing, with clear validation criteria at each stage.

The architecture leverages existing SDK capabilities and integrates cleanly with the current codebase, requiring minimal external dependencies while providing significant user experience improvements.