/** One meeting: what was extracted from it, and the transcript it was extracted from. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { MeetingDetailResponse } from "@meetai/core";
import { deleteMeeting, getMeeting } from "../api.ts";
import { go, PlaceLink } from "../navigation.tsx";
import type { Place } from "../place.ts";
import { formatDate, modelOf } from "../text.ts";
import { Items } from "./Items.tsx";
import { isRunning, JobStatus } from "./JobStatus.tsx";
import { Transcript } from "./Transcript.tsx";
import { Button, Loading, Problem } from "./ui.tsx";

export type MeetingPlace = Extract<Place, { page: "meeting" }>;

export function MeetingPane({ place, readOnly }: { place: MeetingPlace; readOnly: boolean }) {
  const detail = useQuery({
    queryKey: ["meeting", place.meeting],
    queryFn: () => getMeeting(place.meeting),
    refetchInterval: ({ state }) => (isRunning(state.data?.job) ? 3000 : false),
  });
  return (
    <div className="mx-auto max-w-5xl px-5 py-6 lg:px-10 lg:py-8">
      <PlaceLink to={{ page: "home", project: place.project }} className="mb-4 inline-block text-carbon hover:underline lg:hidden">
        ← Questions and meetings
      </PlaceLink>
      {detail.isPending && <Loading what="the meeting" />}
      {detail.isError && <Problem error={detail.error} retry={detail.refetch} />}
      {detail.isSuccess && <Loaded place={place} detail={detail.data} readOnly={readOnly} />}
    </div>
  );
}

function Loaded({ place, detail, readOnly }: { place: MeetingPlace; detail: MeetingDetailResponse; readOnly: boolean }) {
  const { meeting, job, lines, propositions } = detail;
  const models = [...new Set(propositions.map((claim) => modelOf(claim.extractorVersion)))];
  const tab = (view: MeetingPlace["view"], label: string, n: number) => (
    <PlaceLink
      to={{ ...place, view, lines: [] }}
      aria-current={place.view === view ? "true" : undefined}
      className="-mb-px border-b-2 border-transparent pb-2 font-medium text-carbon hover:border-rule aria-[current]:border-ink aria-[current]:text-ink"
    >
      {label} <span className="font-mono text-sm text-soft">{n}</span>
    </PlaceLink>
  );
  return (
    <>
      <header>
        <h2 className="text-2xl leading-tight font-bold text-balance">{meeting.title}</h2>
        <p className="mt-1.5 text-soft">
          {formatDate(meeting.heldAt)} · {meeting.participants.join(", ")}
        </p>
        {models.length > 0 && <p className="text-sm text-soft">Extracted by {models.join(" and ")}. It can miss things or get them wrong.</p>}
        {!readOnly && <Delete place={place} />}
      </header>
      {job && <JobStatus job={job} />}
      <nav aria-label="Views of this meeting" className="mt-6 flex gap-6 border-b border-rule">
        {tab("items", "Extracted", propositions.length)}
        {tab("transcript", "Transcript", lines.length)}
      </nav>
      {place.view === "items" ? (
        <Items place={place} lines={lines} claims={propositions} running={isRunning(job)} />
      ) : (
        <Transcript place={place} lines={lines} claims={propositions} />
      )}
    </>
  );
}

function Delete({ place }: { place: MeetingPlace }) {
  const [asking, setAsking] = useState(false);
  const queries = useQueryClient();
  const removal = useMutation({
    mutationFn: () => deleteMeeting(place.meeting),
    onSuccess: async () => {
      go({ page: "home", project: place.project }, { replace: true });
      await queries.invalidateQueries({ queryKey: ["meetings", place.project] });
    },
  });
  if (!asking) {
    return (
      <Button look="quiet" className="mt-1 -ml-4" onClick={() => setAsking(true)}>
        Delete this meeting
      </Button>
    );
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <p>The transcript and everything extracted from it will be gone.</p>
      <Button look="danger" disabled={removal.isPending} onClick={() => removal.mutate()}>
        {removal.isPending ? "Deleting…" : "Delete"}
      </Button>
      <Button look="quiet" disabled={removal.isPending} onClick={() => setAsking(false)}>
        Keep it
      </Button>
      {removal.isError && <p className="w-full text-blocker">{removal.error.message}</p>}
    </div>
  );
}
