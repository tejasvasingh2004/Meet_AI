/**
 * What `extractPropositions` does around the model: what it puts in front of
 * the window, how it records who answered, and what happens when a submission
 * cannot be read. Whether the claims are any good is measured in
 * `evals/propositions`, not here.
 */

import { describe, expect, test } from "bun:test";
import type { ExtractionRequest } from "@meetai/core";
import { QwenProxyError, type QwenProxyClient } from "@meetai/proxy/client";
import type { ChatMessage } from "@meetai/proxy/types";
import { EXTRACTOR_VERSION, extractPropositions } from "../src/extraction.ts";

const REQUEST: ExtractionRequest = {
  meeting: { title: "Kickoff", heldAt: "2026-01-05", participants: ["Ana", "Ben"] },
  window: { index: 1, total: 3, lines: [{ index: 4, speaker: "Ana", date: "2026-01-05", time: "10:04", text: "We sell it for 25 Euro." }] },
  preceding: [],
};
const VALUE = { propositions: [{ text: "The selling price is 25 Euro.", type: "decision", speaker: "Ana", confidence: 0.9 }] };
const COMPLETION = { model: "model-a", usage: { prompt_tokens: 10, completion_tokens: 5, completion_tokens_details: { reasoning_tokens: 2 } } };

type Asked = { messages: ChatMessage[]; schema?: Record<string, unknown> };

function clientThat({ toolRun }: { toolRun: () => unknown }) {
  const asked: { tools: Asked[]; plain: Asked[] } = { tools: [], plain: [] };
  const client = {
    async runToolsUntil(messages: ChatMessage[]) {
      asked.tools.push({ messages });
      return { value: toolRun(), completion: COMPLETION, messages, hops: 1 };
    },
    async extract(messages: ChatMessage[], schema: Record<string, unknown>) {
      asked.plain.push({ messages, schema });
      return { value: VALUE, completion: COMPLETION };
    },
  } as unknown as QwenProxyClient;
  return { client, asked };
}
const failing = (code: string) => () => { throw new QwenProxyError(502, code, code); };

describe("extractPropositions", () => {
  test("tells the model which meeting and which part of it the window is", async () => {
    const { client, asked } = clientThat({ toolRun: () => VALUE });
    const { propositions, producedBy } = await extractPropositions(client, REQUEST);

    expect(asked.tools[0]!.messages.at(-1)!.content).toBe(
      "Meeting: Kickoff\nDate: 2026-01-05\nParticipants: Ana, Ben\nPart 2 of 3\n\nAna [10:04 2026-01-05]: We sell it for 25 Euro.",
    );
    expect(propositions).toEqual(VALUE.propositions as typeof propositions);
    expect(producedBy).toBe(`model-a/${EXTRACTOR_VERSION}`);
    expect(asked.plain).toEqual([]);
  });

  test.each(["no_tool_call", "tool_call_invalid", "max_hops_exceeded"])("asks again without tools after %s", async (code) => {
    const { client, asked } = clientThat({ toolRun: failing(code) });
    const { propositions } = await extractPropositions(client, REQUEST);

    expect(propositions).toHaveLength(1);
    expect(asked.plain).toHaveLength(1);
    // The same conversation, plus one message saying how to answer.
    expect(asked.plain[0]!.messages.slice(0, -1)).toEqual(asked.tools[0]!.messages);
    expect(Object.keys(asked.plain[0]!.schema!.properties as object)).toEqual(["propositions"]);
  });

  test("does not hide a proxy that is down behind a second call", async () => {
    const { client, asked } = clientThat({ toolRun: failing("proxy_unreachable") });
    await expect(extractPropositions(client, REQUEST)).rejects.toThrow("proxy_unreachable");
    expect(asked.plain).toEqual([]);
  });
});
