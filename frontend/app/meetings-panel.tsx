"use client";
import { useCallback, useEffect, useRef, useState } from "react";
type Request = <T>(path: string, method?: string, body?: unknown) => Promise<T>;
type Suggestion = {
  id: string;
  title: string;
  description: string;
  assignee_id: string | null;
  due_date: string | null;
  state: string;
  task_id: string | null;
};
type Meeting = {
  id: string;
  title: string;
  transcript: string;
  summary: string;
  event_id: string | null;
  suggestions: Suggestion[];
};
type Project = { id: string; name: string; archived: boolean };
type Person = { id: string; name: string };
export function MeetingsPanel({
  teamId,
  role,
  projects,
  members,
  request,
}: {
  teamId: string;
  role: string;
  projects: Project[];
  members: Person[];
  request: Request;
}) {
  const [open, setOpen] = useState(false),
    [meetings, setMeetings] = useState<Meeting[]>([]),
    [selected, setSelected] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [recording, setRecording] = useState(false),
    [audio, setAudio] = useState<Blob | null>(null);
  const recorder = useRef<MediaRecorder | null>(null),
    stream = useRef<MediaStream | null>(null);
  const refresh = useCallback(async () => {
    try {
      setMeetings(await request<Meeting[]>(`/teams/${teamId}/meetings`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [request, teamId]);
  useEffect(() => {
    if (open) void refresh();
    window.addEventListener("teamos-update", refresh);
    return () => {
      window.removeEventListener("teamos-update", refresh);
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, [refresh, open]);
  const meeting = meetings.find((m) => m.id === selected) || meetings[0];
  async function action(fn: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function startRecording() {
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = media;
      const chunks: Blob[] = [];
      const rec = new MediaRecorder(media);
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.onstop = () => {
        setAudio(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
        media.getTracks().forEach((t) => t.stop());
        setRecording(false);
      };
      recorder.current = rec;
      rec.start();
      setRecording(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function uploadAudio() {
    if (!meeting || !audio) return;
    await action(async () => {
      const res = await fetch(
        `/api/teams/${teamId}/meetings/${meeting.id}/audio`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": audio.type || "audio/webm" },
          body: audio,
        },
      );
      const data = await res.json();
      if (!res.ok)
        throw Error(
          typeof data.detail === "string"
            ? data.detail
            : "Transcription failed",
        );
      setAudio(null);
    });
  }
  return (
    <section className="meetings-panel">
      <button className="secondary" onClick={() => setOpen(!open)}>
        Meeting AI
      </button>
      {open && (
        <div className="meeting-content">
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {role !== "VIEWER" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                void action(async () => {
                  const result = await request<Meeting>(
                    `/teams/${teamId}/meetings`,
                    "POST",
                    { title: form.get("title") },
                  );
                  setSelected(result.id);
                });
              }}
              className="button-row"
            >
              <input
                name="title"
                aria-label="Meeting title"
                placeholder="Meeting title"
                required
                maxLength={200}
              />
              <button className="primary" disabled={busy}>
                Create meeting
              </button>
            </form>
          )}
          {meetings.length > 0 && (
            <>
              <label>
                Meeting
                <select
                  aria-label="Choose meeting"
                  value={meeting?.id || ""}
                  onChange={(e) => setSelected(e.target.value)}
                >
                  {meetings.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title}
                    </option>
                  ))}
                </select>
              </label>
              <h3>{meeting?.title}</h3>
              {meeting?.summary && (
                <div className="meeting-summary">
                  <strong>Summary</strong>
                  <p>{meeting.summary}</p>
                </div>
              )}
              {role !== "VIEWER" && meeting && (
                <>
                  <form
                    key={meeting.id + meeting.transcript}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = new FormData(e.currentTarget);
                      void action(async () => {
                        await request(
                          `/teams/${teamId}/meetings/${meeting.id}/transcript`,
                          "PUT",
                          { transcript: form.get("transcript") },
                        );
                      });
                    }}
                  >
                    <label>
                      Transcript
                      <textarea
                        name="transcript"
                        defaultValue={meeting.transcript}
                        rows={8}
                        maxLength={100000}
                        required
                      />
                    </label>
                    <button className="secondary" disabled={busy}>
                      Save transcript
                    </button>
                  </form>
                  <div className="button-row">
                    <button
                      className="secondary"
                      disabled={busy || recording}
                      onClick={startRecording}
                    >
                      Start recording
                    </button>
                    <button
                      className="secondary"
                      disabled={!recording}
                      onClick={() => recorder.current?.stop()}
                    >
                      Stop recording
                    </button>
                    <button
                      className="secondary"
                      disabled={!audio || busy}
                      onClick={uploadAudio}
                    >
                      Transcribe recording
                    </button>
                    <button
                      className="primary"
                      disabled={!meeting.transcript || busy}
                      onClick={() =>
                        void action(async () => {
                          await request(
                            `/teams/${teamId}/meetings/${meeting.id}/analyze`,
                            "POST",
                          );
                        })
                      }
                    >
                      Generate AI notes
                    </button>
                  </div>
                  <small>
                    Record with everyone's consent. Audio is sent for
                    transcription when you click Transcribe; it is not stored by
                    TeamOS.
                  </small>
                </>
              )}
              {role === "VIEWER" && (
                <p className="meeting-summary">
                  {meeting?.transcript || "No transcript yet."}
                </p>
              )}
              <h3>Suggested tasks</h3>
              {meeting?.suggestions.length === 0 && <p>{meeting.summary ? "The analysis found no explicit action items. Add clearer tasks to the transcript and run it again." : "Save a transcript and click Generate AI notes to find action items."}</p>}
              {meeting?.suggestions.map((s) => (
                <div className="meeting-suggestion" key={s.id}>
                  <strong>{s.title}</strong>
                  <p>{s.description}</p>
                  <small>
                    {s.due_date || "No due date"} ·{" "}
                    {members.find((m) => m.id === s.assignee_id)?.name ||
                      "Unassigned"}{" "}
                    · {s.state.toLowerCase()}
                  </small>
                  {s.state === "PENDING" && role !== "VIEWER" && (
                    <form
                      className="suggestion-review"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const form = new FormData(e.currentTarget);
                        void action(async () => {
                          await request(
                            `/teams/${teamId}/meetings/${meeting!.id}/suggestions/${s.id}/accept`,
                            "POST",
                            {
                              project_id: form.get("project_id"),
                              title: form.get("title"),
                              description: form.get("description"),
                              assignee_id: form.get("assignee_id") || null,
                              due_date: form.get("due_date") || null,
                            },
                          );
                        });
                      }}
                    >
                      <label>
                        Task title
                        <input
                          name="title"
                          defaultValue={s.title}
                          required
                          maxLength={200}
                        />
                      </label>
                      <label>
                        Description
                        <textarea
                          name="description"
                          defaultValue={s.description}
                          maxLength={10000}
                        />
                      </label>
                      <label>
                        Project
                        <select name="project_id" required defaultValue="">
                          <option value="">Choose project</option>
                          {projects
                            .filter((p) => !p.archived)
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        Assignee
                        <select
                          name="assignee_id"
                          defaultValue={s.assignee_id || ""}
                        >
                          <option value="">Unassigned</option>
                          {members.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Due date
                        <input
                          name="due_date"
                          type="date"
                          defaultValue={s.due_date || ""}
                        />
                      </label>
                      <div className="button-row">
                        <button className="primary" disabled={busy}>
                          Add task
                        </button>
                        <button
                          type="button"
                          className="text-button"
                          disabled={busy}
                          onClick={() =>
                            void action(async () => {
                              await request(
                                `/teams/${teamId}/meetings/${meeting!.id}/suggestions/${s.id}/dismiss`,
                                "POST",
                              );
                            })
                          }
                        >
                          Dismiss
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}
