"use client";
import { useState, useEffect, useCallback, FormEvent } from "react";
type Request = <T>(path: string, method?: string, body?: unknown) => Promise<T>;
type Item = {
  id: string;
  title: string;
  kind: string;
  user_id: string | null;
  starts_at: string;
  ends_at: string;
};
type Notice = {
  id: string;
  message: string;
  task_id: string;
  read: boolean;
  created_at: number;
};
type Person = { id: string; name: string };
export function TeamTools({
  teamId,
  userId,
  role,
  members,
  request,
}: {
  teamId: string;
  userId: string;
  role: string;
  members: Person[];
  request: Request;
}) {
  const [tab, setTab] = useState("");
  const [events, setEvents] = useState<Item[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [month, setMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [e, n] = await Promise.all([
        request<Item[]>(`/teams/${teamId}/calendar`),
        request<Notice[]>(`/teams/${teamId}/notifications`),
      ]);
      setEvents(e);
      setNotices(n);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [teamId, request]);
  useEffect(() => {
    void refresh();
    window.addEventListener("teamos-update", refresh);
    const timer = setInterval(refresh, 30000);
    return () => {
      window.removeEventListener("teamos-update", refresh);
      clearInterval(timer);
    };
  }, [refresh]);
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await action(async () => {
      await request(`/teams/${teamId}/calendar`, "POST", {
        title: data.get("title"),
        kind: data.get("kind"),
        starts_at: new Date(String(data.get("start"))).toISOString(),
        ends_at: new Date(String(data.get("end"))).toISOString(),
      });
      form.reset();
    });
  }
  function dayOf(item: Item) {
    return item.kind === "DEADLINE"
      ? item.starts_at
      : new Date(item.starts_at).toLocaleDateString("en-CA");
  }
  const days = Array.from(
    {
      length: new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate(),
    },
    (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1),
  );
  return (
    <section className="team-tools">
      <div className="button-row">
        <button
          className="secondary"
          onClick={() => setTab(tab === "calendar" ? "" : "calendar")}
        >
          Shared calendar
        </button>
        <button
          className="secondary"
          onClick={() => setTab(tab === "notifications" ? "" : "notifications")}
        >
          Notifications ({notices.filter((n) => !n.read).length})
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {tab === "calendar" && (
        <div className="calendar-panel">
          <div className="calendar-title">
            <button
              className="secondary"
              onClick={() =>
                setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))
              }
            >
              Previous
            </button>
            <h2>
              {month.toLocaleDateString(undefined, {
                month: "long",
                year: "numeric",
              })}
            </h2>
            <button
              className="secondary"
              onClick={() =>
                setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))
              }
            >
              Next
            </button>
          </div>
          <div className="calendar-grid">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <strong key={d}>{d}</strong>
            ))}
            {Array.from({ length: month.getDay() }, (_, i) => (
              <div key={`blank${i}`} />
            ))}
            {days.map((day) => {
              const date = day.toLocaleDateString("en-CA");
              return (
                <div className="calendar-day" key={date}>
                  <strong>{day.getDate()}</strong>
                  {events
                    .filter(
                      (e) =>
                        dayOf(e) <= date &&
                        (e.kind === "DEADLINE"
                          ? e.ends_at
                          : new Date(
                              new Date(e.ends_at).getTime() - 1,
                            ).toLocaleDateString("en-CA")) >= date,
                    )
                    .map((e) => (
                      <div key={e.id} className={`calendar-event ${e.kind}`}>
                        <b>{e.title}</b>
                        <small>
                          {e.kind.toLowerCase()} ·{" "}
                          {members.find((m) => m.id === e.user_id)?.name ||
                            "Unassigned"}
                        </small>
                        {e.kind !== "DEADLINE" && (
                          <small>
                            {new Date(e.starts_at).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}{" "}
                            –{" "}
                            {new Date(e.ends_at).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </small>
                        )}
                        {role !== "VIEWER" &&
                          e.kind !== "DEADLINE" &&
                          (e.user_id === userId ||
                            (e.kind === "MEETING" &&
                              ["OWNER", "ADMIN"].includes(role))) && (
                            <button
                              disabled={busy}
                              onClick={() =>
                                action(async () => {
                                  await request(
                                    `/teams/${teamId}/calendar/${e.id}`,
                                    "DELETE",
                                  );
                                })
                              }
                            >
                              Remove
                            </button>
                          )}
                      </div>
                    ))}
                </div>
              );
            })}
          </div>
          {role !== "VIEWER" && (
            <form onSubmit={create} className="event-form">
              <label>
                Event title
                <input name="title" required maxLength={200} />
              </label>
              <label>
                Type
                <select name="kind">
                  <option value="MEETING">Team meeting</option>
                  <option value="LEAVE">My time off</option>
                </select>
              </label>
              <label>
                Starts
                <input name="start" type="datetime-local" required />
              </label>
              <label>
                Ends
                <input name="end" type="datetime-local" required />
              </label>
              <button className="primary" disabled={busy}>
                Add event
              </button>
              <small>
                Times use your local timezone. Leave is added for your account.
              </small>
            </form>
          )}
        </div>
      )}
      {tab === "notifications" && (
        <div className="notification-panel">
          {notices.length === 0 && (
            <p>
              No notifications yet. Assignments, mentions, and followed task
              updates will appear here.
            </p>
          )}
          {notices.map((n) => (
            <div
              className={n.read ? "notification read" : "notification"}
              key={n.id}
            >
              <p>{n.message}</p>
              <small>{new Date(n.created_at * 1000).toLocaleString()}</small>
              {!n.read && (
                <button
                  disabled={busy}
                  className="text-button"
                  onClick={() =>
                    action(async () => {
                      await request(`/notifications/${n.id}/read`, "PATCH");
                    })
                  }
                >
                  Mark read
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

type TaskRef = { id: string; title: string; status: string; version: number };
export function TaskLinks<T extends TaskRef>({
  task,
  tasks,
  canEdit,
  request,
  onChange,
}: {
  task: T;
  tasks: T[];
  canEdit: boolean;
  request: Request;
  onChange: (task: T) => void;
}) {
  const [links, setLinks] = useState<T[]>([]);
  const [choice, setChoice] = useState("");
  const [following, setFollowing] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      setLinks(await request<T[]>(`/tasks/${task.id}/dependencies`));
      setFollowing(
        (await request<{ following: boolean }>(`/tasks/${task.id}/follow`))
          .following,
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }, [task.id, request]);
  useEffect(() => {
    void refresh();
    window.addEventListener("teamos-update", refresh);
    const timer = setInterval(refresh, 30000);
    return () => {
      window.removeEventListener("teamos-update", refresh);
      clearInterval(timer);
    };
  }, [refresh]);
  async function change(path: string, method: string, body?: unknown) {
    setBusy(true);
    setError("");
    try {
      onChange(await request<T>(path, method, body));
      setChoice("");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="dependency-panel">
      <h3>Waiting on</h3>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {links.length === 0 && <p>No blockers linked.</p>}
      {links.map((link) => (
        <div className="dependency-row" key={link.id}>
          <span>
            {link.status === "DONE" ? "✓" : "○"} {link.title}
          </span>
          {canEdit && (
            <button
              disabled={busy}
              className="text-button"
              onClick={() =>
                change(
                  `/tasks/${task.id}/dependencies/${link.id}?version=${task.version}`,
                  "DELETE",
                )
              }
            >
              Remove
            </button>
          )}
        </div>
      ))}
      {canEdit && (
        <div className="button-row">
          <select
            aria-label="Choose blocker"
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
          >
            <option value="">Choose a blocker…</option>
            {tasks
              .filter(
                (t) => t.id !== task.id && !links.some((l) => l.id === t.id),
              )
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
          </select>
          <button
            className="secondary"
            disabled={!choice || busy}
            onClick={() =>
              change(`/tasks/${task.id}/dependencies`, "POST", {
                blocked_by_id: choice,
                version: task.version,
              })
            }
          >
            Add blocker
          </button>
        </div>
      )}
      <button
        className="text-button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await request(
              `/tasks/${task.id}/follow`,
              following ? "DELETE" : "PUT",
            );
            setFollowing(!following);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {following ? "Unfollow task" : "Follow task updates"}
      </button>
      <small> Mention teammates in comments using @their@email.com.</small>
    </section>
  );
}
