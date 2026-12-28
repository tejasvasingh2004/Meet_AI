/**
 * Transcript window → propositions, as one tool-using conversation.
 *
 * The loop itself is `QwenProxyClient.runToolsUntil` (a maintained contract
 * of the proxy): it asks the model, runs each tool call through the handler
 * map, appends the result as a `role: "tool"` message, and stops when the
 * terminal tool is called. This file only assembles the pieces — prompt,
 * window, registry, terminal — and validates what comes back. It names no
 * tool.
 */

import {
  formatTranscript,
  type ExtractionRequest,
  type ExtractionResult,
  type Extractor,
} from "@meetai/core";
import { QwenProxyError, type QwenProxyClient } from "@meetai/proxy/client";
import type { ChatChunk, ChatCompletion, ChatMessage, Mode, ToolCall, ToolChoice } from "@meetai/proxy/types";
import { EXTRACTION_PROMPT } from "./prompts/extraction.ts";
import { toProxyTool } from "./tools/define.ts";
import { extractionTools, submitPropositionsTool } from "./tools/index.ts";
import type { ToolRegistry } from "./tools/registry.ts";

/** Bump when the prompt or the tool set changes in a way that alters output. Persisted on every proposition, after the model's name. */
export const EXTRACTOR_VERSION = "extraction-v3/2026-12";

/**
 * Reasoning counts towards this as well. At the proxy's default of 2048 a dense
 * window could spend all of it on reasoning and submit nothing. Twice that
 * still fits beside the prompt and the window in the model's 8192 tokens.
 */
const MAX_TOKENS = 4096;

export type ExtractOptions = {
  /** Defaults to EXTRACTION_PROMPT; evals swap prompts per run. */
  systemPrompt?: string;
  /** Defaults to `extractionTools`; evals may A/B a tool set. */
  tools?: ToolRegistry;
  /** Default `thinking`, which is what the evals run. */
  mode?: Mode;
  /** Mode for tools' own side calls (reference resolution). Default `fast`. */
  resolverMode?: Mode;
  stream?: boolean;
  /**
   * Default `auto`, which is what the evals run: `mode` decides whether the
   * model reasons first, at the price of a submission that is occasionally
   * unreadable (see `submitWithoutTools`). `required` forces a tool call every
   * turn, but the proxy disables thinking on that path.
   */
  toolChoice?: ToolChoice;
  /** One hop per distinct reference + one per distinct date expression + submit. */
  maxHops?: number;
  onChunk?: (chunk: ChatChunk) => void;
  onToolCall?: (call: ToolCall, result: unknown) => void;
};

/** `ExtractionResult` plus the raw conversation, for evals and debugging. */
export type ExtractionTrace = ExtractionResult & { completion: ChatCompletion; messages: ChatMessage[] };

/** The model finished its turn without a submission that can be read: prose instead of a call, or JSON that breaks the schema. */
const UNREADABLE = new Set(["no_tool_call", "tool_call_invalid", "max_hops_exceeded"]);

/**
 * The second try for a window whose submission could not be read. The same
 * request with the tools taken away, so the records come back as structured
 * output, whose shape the proxy can guarantee where it cannot for a call the
 * model writes itself. Asking the same way again would fail the same way:
 * extraction runs at temperature 0.
 */
async function submitWithoutTools(client: QwenProxyClient, messages: ChatMessage[], mode: Mode) {
  const { name, parameters } = toProxyTool(submitPropositionsTool).function;
  return client.extract<unknown>(
    [
      ...messages,
      {
        role: "user",
        content: `The tools are not available for this part. Reply with what you would have passed to ${name}, as JSON only: {"propositions": [{"text": "...", "type": "...", "speaker": "...", "confidence": 0.9}]}`,
      },
    ],
    parameters!,
    { mode, max_tokens: MAX_TOKENS },
  );
}

/** What the window alone does not say: which meeting this is, who is in it, and how much of it the model is looking at. */
function contextHeader({ meeting, window }: ExtractionRequest): string {
  return [
    `Meeting: ${meeting.title}`,
    `Date: ${meeting.heldAt}`,
    `Participants: ${meeting.participants.join(", ")}`,
    `Part ${window.index + 1} of ${window.total}`,
  ].join("\n");
}

export async function extractPropositions(
  client: QwenProxyClient,
  request: ExtractionRequest,
  options: ExtractOptions = {},
): Promise<ExtractionTrace> {
  const tools = options.tools ?? extractionTools;
  const terminal = submitPropositionsTool;
  const toolCalls: Record<string, number> = {};
  const started = performance.now();

  const messages: ChatMessage[] = [
    { role: "system", content: options.systemPrompt ?? EXTRACTION_PROMPT },
    { role: "user", content: `${contextHeader(request)}\n\n${formatTranscript(request.window.lines)}` },
  ];
  const handlers = tools.handlers(
    { client, transcript: [...request.preceding, ...request.window.lines], resolverMode: options.resolverMode ?? "fast" },
    (name) => void (toolCalls[name] = (toolCalls[name] ?? 0) + 1),
  );

  const mode = options.mode ?? "thinking";
  const { value, completion, messages: transcript, hops } = await client
    .runToolsUntil<unknown>(messages, [...tools.proxyTools(), toProxyTool(terminal)], terminal.name, handlers, {
      mode,
      temperature: 0,
      max_tokens: MAX_TOKENS,
      maxHops: options.maxHops ?? 10,
      stream: options.stream,
      toolChoice: options.toolChoice ?? "auto",
      onChunk: options.onChunk,
      onToolCall: options.onToolCall,
    })
    .catch(async (error: unknown) => {
      if (!(error instanceof QwenProxyError && UNREADABLE.has(error.code))) throw error;
      return { ...(await submitWithoutTools(client, messages, mode)), messages, hops: 1 };
    });

  const { propositions } = terminal.parameters.parse(value);
  const usage = completion.usage;
  return {
    propositions,
    producedBy: `${completion.model}/${EXTRACTOR_VERSION}`,
    usage: {
      hops,
      toolCalls,
      promptTokens: usage.prompt_tokens,
      completionTokens: usage.completion_tokens,
      reasoningTokens: usage.completion_tokens_details.reasoning_tokens,
      ms: Math.round(performance.now() - started),
    },
    completion,
    messages: transcript,
  };
}

/** The core `Extractor` contract, for the API's composition root. */
export function createExtractor(client: QwenProxyClient, options: ExtractOptions = {}): Extractor {
  return {
    version: EXTRACTOR_VERSION,
    async extract(request) {
      const { propositions, producedBy, usage } = await extractPropositions(client, request, options);
      return { propositions, producedBy, usage };
    },
  };
}
