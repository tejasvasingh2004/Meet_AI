/**
 * Questions that ask for all of something: "What are the action items?", "Who
 * was there?", "What was decided in the kickoff?". Search does badly at these.
 * It looks for claims that resemble the question, and no action item resembles
 * the words "action item".
 *
 * Such a question is recognised by having nothing else in it. Every word has
 * to name a kind, name the meeting, or be one of the small words in between.
 * A single other word, like a topic or a person, makes it an ordinary
 * question, which search is good at. So nothing is lost by not recognising
 * one: it is answered the way it always was.
 */

import type { Meeting, PropositionType } from "@meetai/core";

/** One of the lists the web app has a page for, and what to call what is in it. */
export type Kind = { types: PropositionType[]; one: string; many: string };

export type Wanted = {
  /** Every claim of these kinds. */
  kinds: Kind[];
  /** Who spoke, when, and for how long. "When do we start?" can also be about something else, so these come on top of what search finds. */
  facts: boolean;
  /** The meetings it is about: the one it names, or all of them. */
  meetings: Meeting[];
};

const list = (words: string) => words.split(/\s+/);

const kind = (one: string, many: string, ...types: PropositionType[]): Kind => ({ types, one, many });
const BLOCKERS = kind("blocker", "blockers", "blocker");
const RISKS = kind("risk", "risks", "risk");

const KINDS: Array<[words: string[], kinds: Kind[]]> = [
  [
    list("decision decisions decide decides decided agree agreed agreement agreements conclusion conclusions conclude concluded"),
    [kind("decision", "decisions", "decision")],
  ],
  [
    list("action actions item items task tasks todo commitment commitments assigned assignment assignments next step steps"),
    [kind("action item", "action items", "action_item", "commitment")],
  ],
  [list("owner owners own owns responsible responsibility responsibilities role roles duty duties"), [kind("owner", "owners", "ownership")]],
  [list("blocker blockers blocked blocking stuck obstacle obstacles"), [BLOCKERS]],
  [list("risk risks concern concerns"), [RISKS]],
  [list("problem problems issue issues"), [BLOCKERS, RISKS]],
  [list("open question questions unresolved undecided unanswered unclear"), [kind("open question", "open questions", "open_question")]],
  [list("deadline deadlines due"), [kind("deadline", "deadlines", "deadline")]],
  [list("requirement requirements constraint constraints"), [kind("requirement", "requirements", "requirement", "constraint")]],
  [list("dependency dependencies"), [kind("dependency", "dependencies", "dependency")]],
  [list("status progress update updates"), [kind("status update", "status updates", "status")]],
];
const KINDS_OF = new Map(KINDS.flatMap(([words, kinds]) => words.map((word) => [word, kinds] as const)));

/** "Who was there?" asks for facts. "Who owns what?" and "When are the deadlines?" ask for the kind they name. */
const ASKING = new Set(["who", "when"]);

const FACTS = new Set(
  list(
    "attend attends attended attendee attendees attending attendance participant participants participate participated " +
      "member members people person persons speaker speakers speak spoke talk talked join joined present took part " +
      "date time times start started begin began end ended finish finished long last lasted duration minutes",
  ),
);

const SMALL = new Set(
  list(
    "a an the this that these those there here it its they them their we us our you your i me my he she " +
      "is are was were be been do did does done has have had will would can could should " +
      "what which how many much number count total all any every each some both most main key important biggest " +
      "of in at on for from to by with during and or so far just still yet now new " +
      "list show tell give name names made taken recorded please everyone everybody anyone anybody team group " +
      "meeting meetings call calls session sessions discussion transcript recording project",
  ),
);

/** Wordings whose single words would say something else. */
const PHRASES: Array<[RegExp, string]> = [
  [/\bwho (?:does|did|do|will do|is doing) what\b/g, "owners"],
  [/\bto[ -]?dos?\b|\bto be done\b|\bfollow[ -]?ups?\b/g, "todo"],
  [/\bnot (?:yet |been )*(?:decided|agreed|settled|resolved|answered|clear)\b/g, "undecided"],
];

export function whatIsWanted(question: string, meetings: Meeting[]): Wanted | null {
  const text = PHRASES.reduce((t, [phrase, word]) => t.replace(phrase, word), question.toLowerCase().replace(/[’']s\b/g, ""));
  const kinds = new Set<Kind>();
  const others: string[] = [];
  let [facts, asking] = [false, false];
  for (const word of wordsOf(text)) {
    const named = KINDS_OF.get(word);
    if (named) for (const one of named) kinds.add(one);
    else if (ASKING.has(word)) asking = true;
    else if (FACTS.has(word)) facts = true;
    else if (!SMALL.has(word)) others.push(word);
  }
  // "In the kickoff" names a meeting. "When is the launch?" does not, even when there was a "Launch sync".
  const place = new Set(wordsOf(/\b(?:in|at|from|of|during)\b(.*)/s.exec(text)?.[1] ?? ""));
  const about = meetings.filter(({ title }) => {
    const titled = new Set(wordsOf(title.toLowerCase()));
    return others.every((word) => place.has(word) && titled.has(word));
  });
  if (kinds.size === 0 && asking) facts = true;
  return (kinds.size > 0 || facts) && about.length > 0 ? { kinds: [...kinds], facts, meetings: about } : null;
}

const wordsOf = (text: string) => text.match(/[\p{L}\p{N}]+/gu) ?? [];
