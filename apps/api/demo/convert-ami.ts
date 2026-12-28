/**
 * Converts AMI Meeting Corpus manual annotations (NXT XML) into meetAI's
 * transcript grammar, `Speaker [HH:MM YYYY-MM-DD]: text`.
 *
 *   bun apps/api/demo/convert-ami.ts <path to extracted ami_public_manual_1.6.2>
 *
 * Writes `apps/api/demo/meetings/<observation>.txt` for each meeting in
 * MEETINGS below. The output is checked in, so this only needs re-running to
 * change the selection or the conversion; the corpus itself is not.
 *
 * What the conversion does, so the attribution can state it exactly:
 * - each transcriber segment becomes one utterance, its text the segment's
 *   words joined with punctuation attached; laughter, gaps and disfluency
 *   markers are dropped, the words themselves are kept verbatim;
 * - consecutive segments by the same speaker less than MERGE_GAP_S apart are
 *   joined into one line;
 * - lines are ordered by start time across all four speakers;
 * - speakers are named by their scenario role, not their participant id;
 * - AMI records each meeting's date and elapsed time but not its start time,
 *   so the clock is an assumed start (MEETINGS[].start) plus elapsed time.
 *
 * Source: AMI Meeting Corpus, https://groups.inf.ed.ac.uk/ami/ — CC BY 4.0.
 */

import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatTranscriptLine, parseTranscript, type TranscriptLine } from "@meetai/core";

type MeetingSpec = { observation: string; title: string; date: string; start: string };

/** ES2002 is one design team's four-meeting series: kickoff, functional, conceptual and detailed design. */
export const MEETINGS: MeetingSpec[] = [
  { observation: "ES2002a", title: "Remote control design — kickoff", date: "2004-12-13", start: "09:00" },
  { observation: "ES2002b", title: "Remote control design — functional design", date: "2004-12-13", start: "10:00" },
  { observation: "ES2002c", title: "Remote control design — conceptual design", date: "2004-12-13", start: "11:00" },
  { observation: "ES2002d", title: "Remote control design — detailed design", date: "2004-12-13", start: "13:00" },
];

const ROLE_NAMES: Record<string, string> = {
  PM: "Project Manager",
  ID: "Industrial Designer",
  UI: "UI Designer",
  ME: "Marketing Expert",
};

/** Same-speaker segments closer than this are one line. */
const MERGE_GAP_S = 2;

type Word = { id: string; text: string; punc: boolean };
type Segment = { speaker: string; start: number; end: number; text: string };

const ATTR = (name: string) => new RegExp(`${name}="([^"]*)"`);

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Every element in a words file, in order; only `<w>` carries text, the rest are kept so id ranges resolve. */
function readWords(path: string): { order: string[]; words: Map<string, Word> } {
  const xml = readFileSync(path, "latin1");
  const order: string[] = [];
  const words = new Map<string, Word>();
  for (const m of xml.matchAll(/<(w|vocalsound|disfmarker|gap|nonvocalsound|comment)\b([^>]*?)(?:\/>|>([^<]*)<\/\1>)/g)) {
    const id = ATTR("nite:id").exec(m[2]!)?.[1];
    if (!id) continue;
    order.push(id);
    if (m[1] === "w") words.set(id, { id, text: decodeEntities(m[3] ?? ""), punc: /punc="true"/.test(m[2]!) });
  }
  return { order, words };
}

function joinWords(words: Word[]): string {
  let out = "";
  for (const w of words) {
    if (!w.text) continue;
    out += w.punc || !out ? w.text : ` ${w.text}`;
  }
  return out.trim();
}

function readSegments(dir: string, observation: string, agent: string, speaker: string): Segment[] {
  const { order, words } = readWords(join(dir, "words", `${observation}.${agent}.words.xml`));
  const position = new Map(order.map((id, i) => [id, i]));
  const xml = readFileSync(join(dir, "segments", `${observation}.${agent}.segments.xml`), "latin1");
  const segments: Segment[] = [];
  for (const m of xml.matchAll(/<segment\b([^>]*)>([\s\S]*?)<\/segment>/g)) {
    const start = Number(ATTR("transcriber_start").exec(m[1]!)?.[1]);
    const end = Number(ATTR("transcriber_end").exec(m[1]!)?.[1]);
    const href = /href="[^#]*#id\(([^)]+)\)(?:\.\.id\(([^)]+)\))?"/.exec(m[2]!);
    if (!href || Number.isNaN(start)) continue;
    const from = position.get(href[1]!);
    const to = position.get(href[2] ?? href[1]!);
    if (from === undefined || to === undefined) continue;
    const text = joinWords(order.slice(from, to + 1).flatMap((id) => words.get(id) ?? []));
    if (text) segments.push({ speaker, start, end, text });
  }
  return segments;
}

/** Agent letter (A–D) → role name, from the corpus's own meeting metadata. */
function readSpeakers(dir: string, observation: string): Map<string, string> {
  const xml = readFileSync(join(dir, "corpusResources", "meetings.xml"), "latin1");
  const block = new RegExp(`<meeting\\b[^>]*observation="${observation}"[^>]*>([\\s\\S]*?)</meeting>`).exec(xml);
  if (!block) throw new Error(`${observation}: not in corpusResources/meetings.xml`);
  const speakers = new Map<string, string>();
  for (const m of block[1]!.matchAll(/<speaker\b([^>]*)\/>/g)) {
    const agent = ATTR("nxt_agent").exec(m[1]!)?.[1];
    const role = ATTR("role").exec(m[1]!)?.[1];
    if (agent && role) speakers.set(agent, ROLE_NAMES[role] ?? role);
  }
  return speakers;
}

function clock(start: string, elapsedS: number): string {
  const [h, m] = start.split(":").map(Number);
  const minutes = h! * 60 + m! + Math.floor(elapsedS / 60);
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function convertMeeting(dir: string, spec: MeetingSpec): TranscriptLine[] {
  const speakers = readSpeakers(dir, spec.observation);
  const segments = [...speakers]
    .flatMap(([agent, speaker]) => readSegments(dir, spec.observation, agent, speaker))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: Segment[] = [];
  for (const seg of segments) {
    const last = merged.at(-1);
    if (last && last.speaker === seg.speaker && seg.start - last.end < MERGE_GAP_S) {
      last.text = `${last.text} ${seg.text}`;
      last.end = Math.max(last.end, seg.end);
    } else merged.push({ ...seg });
  }

  return merged.map((seg, index) => ({
    index,
    speaker: seg.speaker,
    date: spec.date,
    time: clock(spec.start, seg.start),
    text: seg.text,
  }));
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: bun apps/api/demo/convert-ami.ts <extracted ami_public_manual dir>");
    process.exit(1);
  }
  const outDir = join(fileURLToPath(new URL(".", import.meta.url)), "meetings");
  mkdirSync(outDir, { recursive: true });
  for (const spec of MEETINGS) {
    const lines = convertMeeting(dir, spec);
    const text = lines.map(formatTranscriptLine).join("\n") + "\n";
    // Round-trip through the one parser: what we write must be what ingestion reads.
    const { lines: parsed, rejected } = parseTranscript(text);
    if (rejected.length || parsed.length !== lines.length) {
      throw new Error(`${spec.observation}: ${rejected.length} lines failed to re-parse`);
    }
    writeFileSync(join(outDir, `${spec.observation}.txt`), text);
    console.log(`${spec.observation}: ${lines.length} lines, ${new Set(lines.map((l) => l.speaker)).size} speakers`);
  }
}
