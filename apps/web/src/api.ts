/**
 * The frontend's only door to the backend: one function per endpoint in
 * @meetai/core/src/contracts/api.ts, typed against the contract. Everything
 * else in this app is UI over these calls. Never call the model proxy from
 * here.
 */

import type {
  AskRequest,
  AskResponse,
  CreateProjectRequest,
  ErrorResponse,
  Id,
  MeetingDetailResponse,
  MeetingSummary,
  OverviewResponse,
  ProcessingJob,
  Project,
  SettingsResponse,
  UploadMeetingRequest,
  UploadMeetingResponse,
} from "@meetai/core";

/** A request that did not work, with a message that can be shown as it is. */
export class ApiError extends Error {
  constructor(
    /** 0 when there was no answer at all. */
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function call<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) Object.assign(init, { body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const response = await fetch(`/api${path}`, init).catch(() => {
    throw new ApiError(0, "The server cannot be reached. Check your connection, then try again.");
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (data as Partial<ErrorResponse> | null)?.error?.message;
    throw new ApiError(response.status, message ?? `The server answered with an error (${response.status}).`);
  }
  return data as T;
}

const at = (id: Id) => encodeURIComponent(id);

export const getSettings = () => call<SettingsResponse>("GET", "/settings");
export const createProject = (body: CreateProjectRequest) => call<Project>("POST", "/projects", body);
export const getOverview = (projectId: Id) => call<OverviewResponse>("GET", `/projects/${at(projectId)}/overview`);
export const listMeetings = (projectId: Id) => call<MeetingSummary[]>("GET", `/projects/${at(projectId)}/meetings`);
export const uploadMeeting = (projectId: Id, body: UploadMeetingRequest) =>
  call<UploadMeetingResponse>("POST", `/projects/${at(projectId)}/meetings`, body);
export const getMeeting = (id: Id) => call<MeetingDetailResponse>("GET", `/meetings/${at(id)}`);
export const deleteMeeting = (id: Id) => call<null>("DELETE", `/meetings/${at(id)}`);
export const retryJob = (id: Id) => call<ProcessingJob>("POST", `/jobs/${at(id)}/retry`);
export const ask = (projectId: Id, body: AskRequest) => call<AskResponse>("POST", `/projects/${at(projectId)}/ask`, body);
