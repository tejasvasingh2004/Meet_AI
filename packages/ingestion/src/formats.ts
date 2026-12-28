/**
 * Transcripts as people have them, rewritten in the line grammar of
 * `@meetai/core`: the exports of Zoom, Teams and Google Meet, subtitle files,
 * and plain `Name: what was said`.
 *
 * This is not another parser of the grammar. It produces text in it, and
 * `parseTranscript` reads that text like any other upload. What is already in
 * the grammar comes back untouched, so a mistake in it is reported by line.
 *
 * The grammar has times to the minute. An export counts from the start of the
 * recording, and that is what is kept: 00:12 is twelve minutes in.
 */

import { formatTranscriptLine, parseTranscript, type IsoDate } from "@meetai/core";

type Stamp = { parts: number[]; half: string | undefined };
type Turn = { speaker: string; at: Stamp | null; text: string };

const TIME = String.raw`(?:\d{1,2}:)?\d{1,3}:\d{2}(?:[.,]\d{1,3})?(?:\s?[AaPp][Mm])?`;
const NAME = String.raw`[^\s:[\]()<>][^:[\]<>]{0,60}?`;

/** `00:00:03.369 --> 00:00:05.119`, in WebVTT and SubRip files. */
const CUE = new RegExp(`^(${TIME})\\s+-->`);
/** WebVTT's way to say who speaks, used by Teams. */
const VOICE = /^<v(?:\.[^\s>]+)? ([^>]+)>/;
/** `Dana Lee  0:12`, with what was said on the lines below. */
const HEADER = new RegExp(`^(${NAME})\\s+[[(]?(${TIME})[\\])]?$`);
/** `Dana: …`, with an optional time before or after the name, bare or in brackets. */
const INLINE = new RegExp(`^(?:[[(]?(${TIME})[\\])]?\\s*[-–]?\\s*)?(${NAME})(?:\\s*[[(](${TIME})[\\])])?\\s*:\\s+(\\S.*)$`);
/** A time on its own line, as Google Meet writes every few minutes. */
const TIME_ALONE = new RegExp(`^[[(]?(${TIME})[\\])]?$`);

/** A cue is a few words long. Those of one speaker are joined, up to about this many characters, so that a quote is a sentence. */
const JOINED_CUES_CHARS = 240;

export function toTranscript(text: string, heldAt: IsoDate): string {
  if (parseTranscript(text).lines.length > 0) return text;
  // Single spaces also keep the patterns above from backtracking over a long run of them: this is a stranger's text.
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((row) => row.replace(/\s+/g, " ").trim());
  const turns = (rows.some((row) => CUE.test(row)) ? readCues(rows) : (readHeaders(rows) ?? readInline(rows))).filter((turn) => turn.text);
  if (turns.length === 0) return text;

  const clock = clockFor(turns.flatMap((turn) => turn.at ?? []));
  return turns
    .map(({ speaker, at, text }, index) => formatTranscriptLine({ index, speaker, date: heldAt, time: at ? clock(at) : "00:00", text }))
    .join("\n");
}

function stamp(raw: string): Stamp {
  const [, digits, half] = /^([\d:]+)(?:[.,]\d+)?\s?([AaPp][Mm])?$/.exec(raw)!;
  return { parts: digits!.split(":").map(Number), half: half?.toLowerCase() };
}

/**
 * `10:02` is either two minutes past ten or ten minutes and two seconds in. A
 * recording starts near zero and can run past 23 minutes; a time of day does
 * neither (for a meeting that is not held at night).
 */
function clockFor(stamps: Stamp[]): (stamp: Stamp) => string {
  const short = stamps.filter(({ parts, half }) => parts.length === 2 && !half);
  const elapsed = short.length > 0 && (short[0]!.parts[0]! < 5 || short.some(({ parts }) => parts[0]! > 23));
  return ({ parts, half }) => {
    let minutes = parts.length === 3 || half || !elapsed ? parts[0]! * 60 + parts[1]! : parts[0]!;
    if (half) minutes = (minutes % 720) + (half === "pm" ? 720 : 0);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;
  };
}

function readCues(rows: string[]): Turn[] {
  const turns: Turn[] = [];
  for (let i = 0; i < rows.length; i++) {
    const start = CUE.exec(rows[i]!)?.[1];
    if (!start) continue;
    const said: string[] = [];
    while (rows[i + 1]) said.push(rows[++i]!);
    const text = said.join(" ");
    const voice = VOICE.exec(text)?.[1]?.trim();
    const plain = text.replace(/<[^<>]*>/g, "").trim();
    const named = voice ? undefined : INLINE.exec(plain);

    const last = turns.at(-1);
    const turn: Turn = {
      speaker: voice ?? named?.[2]!.trim() ?? last?.speaker ?? "Speaker",
      at: stamp(start),
      text: named ? named[4]! : plain,
    };
    if (last && last.speaker === turn.speaker && last.text.length < JOINED_CUES_CHARS && !/[.?!]$/.test(last.text)) {
      last.text = `${last.text} ${turn.text}`.trim();
    } else {
      turns.push(turn);
    }
  }
  return turns;
}

/** Null when names do not stand on lines of their own. One such line can be chance, two are a pattern. */
function readHeaders(rows: string[]): Turn[] | null {
  if (rows.filter((row) => HEADER.test(row)).length < 2) return null;
  const turns: Turn[] = [];
  for (const row of rows) {
    const header = HEADER.exec(row);
    if (header) turns.push({ speaker: header[1]!.trim(), at: stamp(header[2]!), text: "" });
    else if (row && turns.length > 0) turns.at(-1)!.text += turns.at(-1)!.text ? ` ${row}` : row;
  }
  return turns;
}

function readInline(rows: string[]): Turn[] {
  const turns: Turn[] = [];
  let at: Stamp | null = null;
  for (const row of rows) {
    const alone = TIME_ALONE.exec(row)?.[1];
    const turn = alone ? null : INLINE.exec(row);
    if (alone) at = stamp(alone);
    else if (turn) turns.push({ speaker: turn[2]!.trim(), at: turn[1] || turn[3] ? stamp((turn[1] ?? turn[3])!) : at, text: turn[4]! });
    // A line without a name continues the turn before it. Before the first turn it is a title or a disclaimer.
    else if (row && turns.length > 0) turns.at(-1)!.text += ` ${row}`;
  }
  return turns;
}
