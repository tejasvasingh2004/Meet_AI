import type { UseQueryResult } from "@tanstack/react-query";
import type { Id, MeetingSummary } from "@meetai/core";
import { PlaceLink } from "../navigation.tsx";
import { formatDate, summarize } from "../text.ts";
import { describeJob } from "./JobStatus.tsx";
import { Loading, Problem } from "./ui.tsx";

export function MeetingList({ project, meetings, openId }: { project: Id; meetings: UseQueryResult<MeetingSummary[]>; openId: Id | undefined }) {
  return (
    <section aria-labelledby="meetings">
      <h2 id="meetings" className="font-bold">
        Meetings
      </h2>
      <div className="mt-2">
        {meetings.isPending && <Loading what="the meetings" />}
        {meetings.isError && <Problem error={meetings.error} retry={meetings.refetch} />}
        {meetings.data?.length === 0 && <p className="text-soft">None yet.</p>}
      </div>
      <ul className="-mx-3 space-y-0.5">
        {meetings.data?.map(({ meeting, job, claimCounts }) => (
          <li key={meeting.id}>
            <PlaceLink
              to={{ page: "meeting", project, meeting: meeting.id, view: "items", lines: [] }}
              aria-current={meeting.id === openId ? "true" : undefined}
              className="block rounded-md px-3 py-2 hover:bg-paper/60 lg:aria-[current]:bg-paper"
            >
              <span className="block font-medium">{meeting.title}</span>
              <span className="block text-sm text-soft">
                {formatDate(meeting.heldAt)} · {job && job.status !== "completed" ? describeJob(job) : summarize(claimCounts)}
              </span>
            </PlaceLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
