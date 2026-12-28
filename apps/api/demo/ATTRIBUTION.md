# Demo data attribution

The four meetings in `meetings/` are derived from the **AMI Meeting Corpus**,
scenario series **ES2002** (meetings ES2002a–d): one four-person design team
working on a new TV remote control across a kickoff, functional design,
conceptual design and detailed design meeting.

- Source: AMI Meeting Corpus, manual annotations release 1.7 (the archive is named 1.6.2),
  <https://groups.inf.ed.ac.uk/ami/>
- Licence: [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/),
  as stated in the archive's `LICENCE.txt`.
- Citation: Carletta, J. et al. (2005). *The AMI Meeting Corpus: A
  Pre-announcement.* Machine Learning for Multimodal Interaction (MLMI 2005).

The meetings are role-played scenario meetings recorded by the AMI project and
released publicly for research and reuse.

## Changes made

The transcripts are **adapted**, not copied verbatim. `convert-ami.ts` does the
conversion and is the exact record of it:

- Each transcriber segment becomes one line; its words are kept verbatim and
  joined with punctuation attached.
- Laughter, gap and disfluency markers are dropped.
- Letters that are spelled out, `T_V_` in the corpus, are written `TV`.
- Consecutive segments by the same speaker less than two seconds apart are
  joined into one line.
- Speakers are named by their scenario role (Project Manager, Industrial
  Designer, UI Designer, Marketing Expert) instead of their participant ids.
- AMI records each meeting's date (13 December 2004) and elapsed time but not
  its start time. Clock times in the lines are an **assumed** start (09:00,
  10:00, 11:00 and 13:00) plus the elapsed time, at minute precision.

To regenerate: download `ami_public_manual_1.6.2.zip` from the AMI site,
extract it, and run `bun apps/api/demo/convert-ami.ts <extracted dir>`.
