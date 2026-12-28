import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import type { SettingsResponse } from "@meetai/core";
import { ApiError, uploadMeeting } from "../api.ts";
import { go, PlaceLink } from "../navigation.tsx";
import { ensureOwnProject, forgetOwnProject } from "../ownProject.ts";
import { Button } from "./ui.tsx";

/** Invented, so that the form can be tried without a transcript at hand. */
const EXAMPLE = {
  title: "Launch sync (example)",
  transcript: `Priya [10:00 2026-09-07]: Okay, the launch date. I say we launch on 21 September, two weeks from today.
Arjun [10:01 2026-09-07]: Agreed, 21 September it is. But I still have no access to the payment sandbox, so I am blocked on testing refunds.
Priya [10:01 2026-09-07]: Who can fix that?
Meera [10:02 2026-09-07]: I will call the payment provider tomorrow and get us the sandbox keys.
Arjun [10:03 2026-09-07]: Great. Then I will write the refund tests by Friday.
Priya [10:04 2026-09-07]: One more thing. We are dropping the gift cards from this release, because support cannot handle the extra questions yet.
Meera [10:05 2026-09-07]: Fine with me. Do we still want the discount codes?
Priya [10:05 2026-09-07]: I don't know yet. Let's decide that on Thursday.`,
};

const today = () => new Date().toLocaleDateString("sv-SE");

export function UploadForm({ settings }: { settings: SettingsResponse }) {
  const [title, setTitle] = useState("");
  const [heldAt, setHeldAt] = useState(today);
  const [transcript, setTranscript] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const queries = useQueryClient();
  const max = settings.limits.transcriptChars;

  const upload = useMutation({
    mutationFn: async () => {
      const body = { title: title.trim(), heldAt, transcript };
      try {
        return await uploadMeeting(await ensureOwnProject(), body);
      } catch (error) {
        // The project this browser remembers can be gone from the server. Then a new one is as good.
        if (!(error instanceof ApiError && error.status === 404)) throw error;
        forgetOwnProject();
        return uploadMeeting(await ensureOwnProject(), body);
      }
    },
    onSuccess: async ({ meeting }) => {
      await queries.invalidateQueries({ queryKey: ["meetings", meeting.projectId] });
      go({ page: "meeting", project: meeting.projectId, meeting: meeting.id, view: "items", lines: [] });
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    upload.mutate();
  };
  const field = "mt-1 block w-full rounded-md border border-rule bg-paper p-2.5";

  return (
    <form onSubmit={submit} className="mx-auto max-w-3xl px-5 py-6 lg:px-10 lg:py-8">
      <PlaceLink to={{ page: "home", project: null }} className="mb-4 inline-block text-carbon hover:underline lg:hidden">
        ← Questions and meetings
      </PlaceLink>
      <h2 className="text-2xl font-bold">Paste a transcript</h2>
      <p className="mt-1.5 text-soft">
        meetAI reads it part by part and picks out what was decided, who does what, and what is blocked. Then you can ask about it.
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
        <label className="font-medium">
          Title
          <input required value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} className={field} />
        </label>
        <label className="font-medium">
          Date
          <input required type="date" value={heldAt} onChange={(event) => setHeldAt(event.target.value)} className={field} />
        </label>
      </div>
      <div className="mt-4 flex items-end justify-between gap-4">
        <label htmlFor="transcript" className="font-medium">
          Transcript
        </label>
        <div className="-my-1 -mr-4 flex">
          <Button look="quiet" onClick={() => file.current?.click()}>
            Open a file
          </Button>
          <Button
            look="quiet"
            onClick={() => {
              setTitle(EXAMPLE.title);
              setHeldAt("2026-09-07");
              setTranscript(EXAMPLE.transcript);
            }}
          >
            Use an example
          </Button>
        </div>
        <input
          ref={file}
          type="file"
          hidden
          accept=".vtt,.srt,.txt"
          onChange={async ({ target }) => {
            const [chosen] = target.files ?? [];
            target.value = ""; // so that choosing the same file again counts as a change
            if (!chosen) return;
            setTranscript(await chosen.text());
            setTitle((title) => title || chosen.name.replace(/\.[^.]+$/, ""));
          }}
        />
      </div>
      <textarea
        id="transcript"
        required
        rows={14}
        value={transcript}
        aria-describedby="format"
        placeholder={"Priya: Okay, the launch date…\nArjun: I say we launch on 21 September."}
        onChange={(event) => setTranscript(event.target.value)}
        className={`${field} font-mono text-sm leading-6 placeholder:text-soft`}
      />
      <p id="format" className="mt-1.5 text-sm text-soft">
        A transcript from Zoom, Teams or Google Meet, or any text where each turn starts with a name: <code className="font-mono">Name: what was said</code>
      </p>
      {transcript.length > max * 0.9 && (
        <p className={`mt-1 text-sm ${transcript.length > max ? "text-blocker" : "text-soft"}`}>
          {transcript.length.toLocaleString("en-US")} of at most {max.toLocaleString("en-US")} characters
        </p>
      )}

      {settings.pasteNotice && <p className="mt-5 rounded-md border-l-4 border-marker bg-desk px-4 py-3">{settings.pasteNotice}</p>}
      <p className="mt-4 text-sm text-soft">There are no accounts: anyone who has the link to your meeting can read it. You can delete it at any time.</p>

      <div className="mt-5 flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={upload.isPending || transcript.length > max}>
          {upload.isPending ? "Adding…" : "Add the meeting"}
        </Button>
        {upload.isError && (
          <p role="alert" className="text-blocker">
            {upload.error.message}
          </p>
        )}
      </div>
    </form>
  );
}
