/**
 * The frame: questions and meetings on the left, one meeting on the right, so
 * that following a citation never takes the answer off the screen. On a narrow
 * screen the two take turns.
 */

import { useQuery } from "@tanstack/react-query";
import type { Id, SettingsResponse } from "@meetai/core";
import { getSettings, listMeetings } from "./api.ts";
import { AskPanel } from "./components/AskPanel.tsx";
import { MeetingList } from "./components/MeetingList.tsx";
import { MeetingPane } from "./components/MeetingPane.tsx";
import { Loading, Problem } from "./components/ui.tsx";
import { UploadForm } from "./components/UploadForm.tsx";
import { isRunning } from "./components/JobStatus.tsx";
import { PlaceLink, usePlace } from "./navigation.tsx";
import { useOwnProject } from "./ownProject.ts";
import type { Place } from "./place.ts";

export function App() {
  const settings = useQuery({ queryKey: ["settings"], queryFn: getSettings, staleTime: Infinity });
  if (settings.isSuccess) return <Workspace settings={settings.data} />;
  return (
    <div className="mx-auto max-w-md p-8">
      {settings.isError ? <Problem error={settings.error} retry={settings.refetch} /> : <Loading what="the meetings" />}
    </div>
  );
}

function Workspace({ settings }: { settings: SettingsResponse }) {
  const place = usePlace();
  const own = useOwnProject();
  const sample = settings.sampleProjectId;
  const project = place.page === "new" ? own : (place.project ?? sample ?? own);

  const meetings = useQuery({
    queryKey: ["meetings", project],
    queryFn: () => listMeetings(project!),
    enabled: project !== null,
    refetchInterval: ({ state }) => (state.data?.some((m) => isRunning(m.job)) ? 3000 : false),
  });
  // With nothing chosen, a wide screen has room to show the first meeting anyway.
  const openId = place.page === "meeting" ? place.meeting : place.page === "home" ? meetings.data?.[0]?.meeting.id : undefined;
  const open = meetings.data?.find((m) => m.meeting.id === openId)?.meeting;
  const shown: Place | null =
    place.page === "meeting" ? place : project && openId ? { page: "meeting", project, meeting: openId, view: "items", lines: [] } : null;

  return (
    <div className="lg:grid lg:h-dvh lg:grid-cols-[25rem_minmax(0,1fr)]">
      <div className={`flex flex-col gap-7 px-5 py-6 lg:overflow-y-auto ${place.page === "home" ? "" : "max-lg:hidden"}`}>
        <header>
          <h1 className="text-2xl leading-tight font-bold text-balance">Ask your meetings, with receipts</h1>
          <p className="mt-1.5 text-soft">Every answer links to the moment in the transcript it came from.</p>
          <ProjectTabs sample={sample} own={own} project={project} pasting={place.page === "new"} />
        </header>
        {project && (
          <AskPanel
            key={project}
            project={project}
            open={open}
            ready={meetings.data?.some((m) => Object.keys(m.claimCounts).length > 0) ?? false}
            maxChars={settings.limits.questionChars}
            examples={project === sample}
          />
        )}
        {project && <MeetingList project={project} meetings={meetings} openId={openId} />}
        {sample && project === sample && <Credits />}
      </div>
      <main className={`bg-paper lg:overflow-y-auto lg:border-l lg:border-rule ${place.page === "home" ? "max-lg:hidden" : "min-h-dvh"}`}>
        {place.page === "new" ? (
          <UploadForm settings={settings} />
        ) : shown?.page === "meeting" ? (
          <MeetingPane key={shown.meeting} place={shown} readOnly={shown.project === sample} />
        ) : (
          meetings.isSuccess && <Empty />
        )}
      </main>
    </div>
  );
}

function ProjectTabs({ sample, own, project, pasting }: { sample: Id | null; own: Id | null; project: Id | null; pasting: boolean }) {
  const tab = (to: Place, label: string, current: boolean) => (
    <PlaceLink
      to={to}
      aria-current={current ? "page" : undefined}
      className="rounded-md px-3 py-1.5 font-medium text-carbon hover:underline aria-[current]:bg-paper aria-[current]:text-ink aria-[current]:no-underline"
    >
      {label}
    </PlaceLink>
  );
  return (
    <nav aria-label="Which meetings" className="mt-4 -ml-3 flex flex-wrap gap-1">
      {sample && tab({ page: "home", project: sample }, "Sample meetings", !pasting && project === sample)}
      {own && tab({ page: "home", project: own }, "Your meetings", !pasting && project === own)}
      {tab({ page: "new" }, "Paste a transcript", pasting)}
    </nav>
  );
}

function Empty() {
  return (
    <div className="mx-auto max-w-md px-6 py-20 text-center">
      <h2 className="text-xl font-bold">No meetings here yet</h2>
      <p className="mt-2 text-soft">Paste a transcript, and meetAI picks out what was decided, who does what, and what is blocked.</p>
      <PlaceLink to={{ page: "new" }} className="mt-5 inline-block rounded-md bg-carbon px-4 py-2 font-medium text-paper hover:opacity-90">
        Paste a transcript
      </PlaceLink>
    </div>
  );
}

function Credits() {
  const link = "text-carbon underline underline-offset-2";
  return (
    <p className="mt-auto text-sm text-soft">
      Sample meetings adapted from the{" "}
      <a className={link} href="https://groups.inf.ed.ac.uk/ami/" rel="noreferrer">
        AMI Meeting Corpus
      </a>
      ,{" "}
      <a className={link} href="https://creativecommons.org/licenses/by/4.0/" rel="noreferrer">
        CC BY 4.0
      </a>
      . Start times are assumed.
    </p>
  );
}
