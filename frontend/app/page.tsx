"use client";
import { TeamTools, TaskLinks } from "./team-tools";
import { MeetingsPanel } from "./meetings-panel";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  LayoutGrid,
  List,
  Plus,
  Search,
  X,
  Circle,
  CircleCheck,
  CircleDashed,
  Users,
  LogOut,
  ChevronDown,
  CalendarDays,
  MessageSquare,
  Clock3,
  Flag,
  Archive,
  RotateCcw,
  Copy,
  LoaderCircle,
  Layers3,
  Folder,
  CheckCheck,
  Trash2,
  Menu,
} from "lucide-react";

type User = { id: string; name: string; email: string };
type Team = { id: string; name: string; role: string };
type Member = User & { role: string };
type Project = {
  id: string;
  name: string;
  description: string;
  archived: boolean;
};
type Status = "TO_DO" | "IN_PROGRESS" | "DONE";
type Task = {
  id: string;
  project_id: string;
  title: string;
  description: string;
  assignee_id: string | null;
  priority: string;
  status: Status;
  due_date: string | null;
  version: number;
  created_at: number;
};
type Comment = { id: string; body: string; author: string; created_at: number };
type History = {
  id: string;
  actor: string;
  event: string;
  old_value: Task | null;
  new_value: Task;
  created_at: number;
};
type Detail = Task & { comments: Comment[]; history: History[] };
type Draft = Pick<
  Task,
  "title" | "description" | "assignee_id" | "priority" | "status" | "due_date"
>;
const statusLabels: Record<Status, string> = {
  TO_DO: "To do",
  IN_PROGRESS: "In progress",
  DONE: "Done",
};
const statuses = Object.keys(statusLabels) as Status[];
const emptyDraft: Draft = {
  title: "",
  description: "",
  assignee_id: null,
  priority: "MEDIUM",
  status: "TO_DO",
  due_date: null,
};
const editableFields = Object.keys(emptyDraft) as (keyof Draft)[];

class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public latest?: Task,
  ) {
    super(message);
  }
}
async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(
      "We could not reach TeamOS. Check your connection and try again.",
      0,
    );
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data.detail;
    const message =
      typeof detail === "string"
        ? detail
        : detail?.message ||
          (Array.isArray(detail)
            ? detail.map((item: { msg: string }) => item.msg).join(". ")
            : "Something went wrong. Please try again.");
    throw new ApiError(message, response.status, detail?.latest);
  }
  return data;
}
function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}
function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  return (
    <span className={`avatar ${small ? "small" : ""}`} title={name}>
      {initials(name)}
    </span>
  );
}
function dateLabel(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}
function timestamp(value: number) {
  return new Date(value * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
function StatusIcon({ status }: { status: Status }) {
  return status === "DONE" ? (
    <CircleCheck size={17} />
  ) : status === "IN_PROGRESS" ? (
    <CircleDashed size={17} />
  ) : (
    <Circle size={17} />
  );
}
function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "modal wide" : "modal"}
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal-header">
        <h2>{title}</h2>
        <button
          className="icon-button"
          onClick={onClose}
          aria-label="Close dialog"
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "signup">("signup");
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamId, setTeamId] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState("");
  const [members, setMembers] = useState<Member[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [boardLoading, setBoardLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<
    "team" | "project" | "invite" | "members" | "task" | null
  >(null);
  const [inviteToken, setInviteToken] = useState("");
  const [inviteUrl, setInviteUrl] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [query, setQuery] = useState("");
  const [assignee, setAssignee] = useState("");
  const [priority, setPriority] = useState("");
  const [due, setDue] = useState("");
  const [view, setView] = useState<"board" | "list">("board");
  const [mine, setMine] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [selected, setSelected] = useState<Task | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [conflict, setConflict] = useState<Task | null>(null);
  const [detailTab, setDetailTab] = useState<"comments" | "activity">(
    "comments",
  );
  const [comment, setComment] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    if (!teamId || !user || typeof EventSource === "undefined") return;
    const source = new EventSource(`/api/teams/${teamId}/events`);
    source.onmessage = () => {
      setLive(true);
      window.dispatchEvent(new Event("teamos-update"));
    };
    source.onopen = () => setLive(true);
    source.onerror = () => setLive(false);
    source.addEventListener("revoked", () => {
      source.close();
      setLive(false);
      setTeams([]);
      setTasks([]);
      setTeamId("");
      setModal(null);
      void loadTeams().catch(report);
    });
    return () => {
      source.close();
      setLive(false);
    };
  }, [teamId, user]);
  const team = teams.find((item) => item.id === teamId);
  const project = projects.find((item) => item.id === projectId);
  const canManage = team?.role === "OWNER" || team?.role === "ADMIN";
  const canEdit = !!team && team.role !== "VIEWER" && !project?.archived;
  const memberName = (id: string | null) =>
    members.find((m) => m.id === id)?.name || "Unassigned";

  const report = useCallback((err: unknown) => {
    setError(
      err instanceof Error
        ? err.message
        : "Something went wrong. Please try again.",
    );
    if (err instanceof ApiError && err.status === 401) setUser(null);
  }, []);
  async function loadTeams(preferred?: string) {
    const data = await api<Team[]>("/teams");
    setTeams(data);
    setTeamId((current) =>
      data.some((t) => t.id === (preferred || current))
        ? preferred || current
        : data[0]?.id || "",
    );
  }
  useEffect(() => {
    setInviteToken(
      new URLSearchParams(window.location.search).get("invite") || "",
    );
    api<User>("/me")
      .then(async (data) => {
        setUser(data);
        await loadTeams();
      })
      .catch((err) => {
        if (!(err instanceof ApiError && err.status === 401)) report(err);
      })
      .finally(() => setLoading(false));
  }, [report]);
  useEffect(() => {
    if (!teamId || !user) return;
    let alive = true;
    setProjects([]);
    setMembers([]);
    setTasks([]);
    setProjectId("");
    setBoardLoading(true);
    setMine(false);
    setAssignee("");
    Promise.all([
      api<Project[]>(`/teams/${teamId}/projects`),
      api<Member[]>(`/teams/${teamId}/members`),
    ])
      .then(([p, m]) => {
        if (!alive) return;
        setProjects(p);
        setMembers(m);
        setProjectId(p.find((item) => !item.archived)?.id || p[0]?.id || "");
      })
      .catch((err) => {
        if (alive) report(err);
      })
      .finally(() => {
        if (alive) setBoardLoading(false);
      });
    const refreshTeam = () => {
      Promise.all([
        api<Project[]>(`/teams/${teamId}/projects`),
        api<Member[]>(`/teams/${teamId}/members`),
        api<Team[]>("/teams"),
      ])
        .then(([p, m, t]) => {
          if (!alive) return;
          setProjects(p);
          setMembers(m);
          setTeams(t);
        })
        .catch((err) => {
          if (!alive) return;
          if (err instanceof ApiError && err.status === 404) {
            setTasks([]);
            setProjects([]);
            setMembers([]);
            setModal(null);
            void loadTeams().catch(report);
          }
          report(err);
        });
    };
    const timer = setInterval(refreshTeam, 30000);
    window.addEventListener("teamos-update", refreshTeam);
    return () => {
      alive = false;
      window.removeEventListener("teamos-update", refreshTeam);
      clearInterval(timer);
    };
  }, [teamId, user, report]);
  useEffect(() => {
    if (!projectId || !user) return;
    let alive = true;
    setBoardLoading(true);
    setTasks([]);
    setQuery("");
    setPriority("");
    setDue("");
    const refresh = () =>
      api<Task[]>(`/projects/${projectId}/tasks`)
        .then((data) => {
          if (alive) setTasks(data);
        })
        .catch((err) => {
          if (alive) {
            if (
              err instanceof ApiError &&
              (err.status === 403 || err.status === 404)
            )
              setTasks([]);
            report(err);
          }
        })
        .finally(() => {
          if (alive) setBoardLoading(false);
        });
    void refresh();
    const timer = setInterval(refresh, 30000);
    window.addEventListener("teamos-update", refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("teamos-update", refresh);
    };
  }, [projectId, user, report]);
  useEffect(() => {
    if (!selected || modal !== "task") return;
    let alive = true;
    const refresh = () =>
      api<Detail>(`/tasks/${selected.id}`)
        .then((data) => {
          if (alive) setDetail(data);
        })
        .catch((err) => {
          if (alive) report(err);
        });
    void refresh();
    const timer = setInterval(refresh, 30000);
    window.addEventListener("teamos-update", refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("teamos-update", refresh);
    };
  }, [selected, modal, report]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      report(err);
    } finally {
      setBusy(false);
    }
  }
  function closeModal() {
    if (!busy) {
      setModal(null);
      setError("");
      setConfirmDelete(false);
    }
  }
  function openTask(task?: Task, status: Status = "TO_DO") {
    setSelected(task || null);
    setDetail(null);
    setConflict(null);
    setConfirmDelete(false);
    setDetailTab("comments");
    setComment("");
    setError("");
    setDraft(
      task
        ? {
            title: task.title,
            description: task.description,
            assignee_id: task.assignee_id,
            priority: task.priority,
            status: task.status,
            due_date: task.due_date,
          }
        : { ...emptyDraft, status },
    );
    setModal("task");
  }
  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(async () => {
      const values = Object.fromEntries(form.entries());
      const data = await api<User>(`/auth/${authMode}`, "POST", values);
      setUser(data);
      await loadTeams();
    });
  }
  async function createTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(async () => {
      const data = await api<Team>("/teams", "POST", {
        name: form.get("name"),
        sample: form.get("sample") === "on",
      });
      await loadTeams(data.id);
      setModal(null);
      setNotice("Your team is ready.");
    });
  }
  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(async () => {
      const p = await api<Project>(`/teams/${teamId}/projects`, "POST", {
        name: form.get("name"),
        description: form.get("description") || "",
      });
      setProjects((current) => [
        ...current.filter((item) => item.id !== p.id),
        p,
      ]);
      setProjectId(p.id);
      setModal(null);
      setNotice("Project created.");
    });
  }
  async function createInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(async () => {
      const data = await api<{ url: string; email: string }>(
        `/teams/${teamId}/invites`,
        "POST",
        { email: form.get("email"), role: form.get("role") },
      );
      setInviteUrl(data.url);
      setInviteEmail(data.email);
    });
  }
  async function saveTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async () => {
      const changes = selected
        ? Object.fromEntries(
            editableFields
              .filter((key) => draft[key] !== selected[key])
              .map((key) => [key, draft[key]]),
          )
        : draft;
      try {
        const task = await api<Task>(
          selected ? `/tasks/${selected.id}` : `/projects/${projectId}/tasks`,
          selected ? "PATCH" : "POST",
          selected ? { ...changes, version: selected.version } : draft,
        );
        setTasks((current) =>
          selected
            ? current.map((item) => (item.id === task.id ? task : item))
            : [...current, task],
        );
        setModal(null);
        setNotice(selected ? "Task updated." : "Task created.");
      } catch (err) {
        if (err instanceof ApiError && err.latest) setConflict(err.latest);
        throw err;
      }
    });
  }
  async function moveTask(task: Task, status: Status) {
    if (!canEdit || task.status === status) return;
    await run(async () => {
      const changed = await api<Task>(`/tasks/${task.id}`, "PATCH", {
        status,
        version: task.version,
      });
      setTasks((current) =>
        current.map((item) => (item.id === changed.id ? changed : item)),
      );
      setNotice(`Moved to ${statusLabels[status].toLowerCase()}.`);
    });
  }
  async function addComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    await run(async () => {
      await api(`/tasks/${selected.id}/comments`, "POST", { body: comment });
      setComment("");
      setDetail(await api<Detail>(`/tasks/${selected.id}`));
    });
  }
  async function acceptInvite() {
    await run(async () => {
      const data = await api<{ team_id: string }>("/invites/accept", "POST", {
        token: inviteToken,
      });
      setInviteToken("");
      window.history.replaceState({}, "", "/");
      await loadTeams(data.team_id);
      setNotice("You joined the team.");
    });
  }
  const today = new Date().toLocaleDateString("en-CA");
  const filtered = tasks.filter(
    (task) =>
      (!query || task.title.toLowerCase().includes(query.toLowerCase())) &&
      (!mine || task.assignee_id === user?.id) &&
      (!assignee ||
        (assignee === "none"
          ? !task.assignee_id
          : task.assignee_id === assignee)) &&
      (!priority || task.priority === priority) &&
      (!due ||
        (due === "none"
          ? !task.due_date
          : due === "overdue"
            ? !!task.due_date && task.due_date < today && task.status !== "DONE"
            : task.due_date === today)),
  );
  const completed = tasks.filter((task) => task.status === "DONE").length;
  const errorBanner = error && (
    <div className="error" role="alert">
      {error}
      <button
        className="icon-button"
        aria-label="Dismiss error"
        onClick={() => setError("")}
      >
        <X size={16} />
      </button>
    </div>
  );
  const teamForm = (
    <form onSubmit={createTeam} className="form-stack">
      <label>
        Team name
        <input
          name="name"
          autoFocus
          required
          maxLength={100}
          placeholder="e.g. Campus collective"
        />
      </label>
      <label className="checkbox">
        <input name="sample" type="checkbox" />
        <span>
          Add a sample college event project
          <small>Five example tasks to help you explore.</small>
        </span>
      </label>
      <button className="primary" disabled={busy}>
        {busy ? "Creating…" : "Create team"}
      </button>
    </form>
  );

  if (loading)
    return (
      <div className="loading-screen">
        <div className="brand-mark">
          <Layers3 />
        </div>
        <LoaderCircle className="spin" />
        <p>Opening your workspace…</p>
      </div>
    );
  if (!user)
    return (
      <main className="auth-page">
        <section className="auth-story">
          <a className="brand" href="/">
            <span className="brand-mark">
              <Layers3 size={22} />
            </span>
            TeamOS
          </a>
          <div className="auth-copy">
            <span className="eyebrow">A LITTLE MORE TOGETHER</span>
            <h1>
              Good work starts
              <br />
              with a shared plan.
            </h1>
            <p>
              A home for your team’s ideas, everyday tasks, and the small wins
              that add up.
            </p>
            <div className="preview-board">
              <div className="preview-title">
                <span>College event</span>
                <span className="live-label">Team workspace</span>
              </div>
              <div className="preview-columns">
                <div>
                  <span className="preview-heading">To do</span>
                  <div className="preview-card">
                    <span className="priority HIGH">High priority</span>
                    <b>Invite our guest speakers</b>
                    <span className="preview-footer">
                      <Avatar name="Ravi" small />
                      <span>Tuesday</span>
                    </span>
                  </div>
                </div>
                <div>
                  <span className="preview-heading">In progress</span>
                  <div className="preview-card">
                    <span className="priority MEDIUM">Medium priority</span>
                    <b>Book the event room</b>
                    <span className="preview-footer">
                      <Avatar name="Priya" small />
                      <span>Friday</span>
                    </span>
                  </div>
                </div>
              </div>
              <div className="preview-done">
                <CircleCheck size={19} />
                <span>Event theme chosen</span>
                <span>A little progress, together.</span>
              </div>
            </div>
          </div>
          <p className="auth-foot">
            Less chasing updates. More making things happen.
          </p>
        </section>
        <section className="auth-form-wrap">
          <div className="auth-form">
            <span className="eyebrow">YOUR TEAM’S NEXT CHAPTER</span>
            <h2>
              {authMode === "signup"
                ? "Make room for great work."
                : "Welcome back."}
            </h2>
            <p>
              {inviteToken
                ? "Sign in or create an account with your invited email to join the team."
                : authMode === "signup"
                  ? "Create your account and bring your people together."
                  : "Your team and projects are right where you left them."}
            </p>
            {errorBanner}
            <form className="form-stack" onSubmit={authenticate}>
              {authMode === "signup" && (
                <label>
                  Your name
                  <input
                    name="name"
                    required
                    maxLength={80}
                    autoComplete="name"
                    placeholder="Priya Sharma"
                  />
                </label>
              )}
              <label>
                Email address
                <input
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                />
              </label>
              <label>
                Password
                <input
                  name="password"
                  type="password"
                  required
                  minLength={10}
                  maxLength={128}
                  autoComplete={
                    authMode === "signup" ? "new-password" : "current-password"
                  }
                  placeholder="At least 10 characters"
                />
              </label>
              <button className="primary" disabled={busy}>
                {busy
                  ? "Please wait…"
                  : authMode === "signup"
                    ? "Create account"
                    : "Sign in"}
              </button>
            </form>
            <p className="auth-switch">
              {authMode === "signup"
                ? "Already have an account?"
                : "New to TeamOS?"}{" "}
              <button
                onClick={() => {
                  setAuthMode(authMode === "signup" ? "login" : "signup");
                  setError("");
                }}
              >
                {authMode === "signup" ? "Sign in" : "Create an account"}
              </button>
            </p>
          </div>
        </section>
      </main>
    );

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "mobile-open" : ""}`}>
        <a href="/" className="brand">
          <span className="brand-mark">
            <Layers3 size={21} />
          </span>
          TeamOS
        </a>
        <div className="team-switch">
          <span className="team-symbol">
            {team ? initials(team.name) : "T"}
          </span>
          <div>
            <span className="micro-label">WORKSPACE</span>
            <select
              aria-label="Choose team"
              value={teamId}
              onChange={(event) => {
                setTeamId(event.target.value);
                setMobileNav(false);
              }}
            >
              {!teams.length && <option value="">Your teams</option>}
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <ChevronDown size={16} />
        </div>
        <nav>
          <button
            className={!mine ? "nav-item active" : "nav-item"}
            onClick={() => {
              setMine(false);
              setMobileNav(false);
            }}
          >
            <LayoutGrid size={18} />
            Projects
            <span className="nav-count">
              {projects.filter((p) => !p.archived).length}
            </span>
          </button>
          <button
            className={mine ? "nav-item active" : "nav-item"}
            onClick={() => {
              setMine(true);
              setMobileNav(false);
            }}
          >
            <CircleCheck size={18} />
            My tasks
          </button>
          <button
            className="nav-item"
            disabled={!team}
            onClick={() => {
              setModal("members");
              setError("");
            }}
          >
            <Users size={18} />
            Team members
          </button>
        </nav>
        <div className="sidebar-label">
          <span>PROJECTS</span>
          {canManage && (
            <button
              className="icon-button"
              aria-label="Create project"
              onClick={() => {
                setModal("project");
                setError("");
              }}
            >
              <Plus size={17} />
            </button>
          )}
        </div>
        <div className="project-nav">
          {projects.map((p) => (
            <button
              key={p.id}
              className={`project-link ${projectId === p.id ? "selected" : ""}`}
              onClick={() => {
                setProjectId(p.id);
                setMobileNav(false);
              }}
            >
              <Folder size={17} />
              <span>{p.name}</span>
              {p.archived && <Archive size={13} />}
            </button>
          ))}
          {!projects.length && (
            <p className="sidebar-empty">Your projects will appear here.</p>
          )}
        </div>
        <button
          className="new-workspace"
          onClick={() => {
            setModal("team");
            setError("");
          }}
        >
          <Plus size={16} />
          Create another team
        </button>
        <div className="sidebar-bottom">
          <div className="user-info">
            <Avatar name={user.name} />
            <div>
              <strong>{user.name}</strong>
              <span>{team?.role.toLowerCase() || "Your account"}</span>
            </div>
            <button
              className="icon-button"
              aria-label="Sign out"
              onClick={() =>
                run(async () => {
                  await api("/auth/logout", "POST");
                  setUser(null);
                  setTeams([]);
                  setTeamId("");
                  setProjects([]);
                  setTasks([]);
                  setError("");
                })
              }
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
      <main className="workspace">
        <header className="topbar">
          <div>
            <button
              className="icon-button mobile-menu"
              aria-label="Toggle navigation"
              onClick={() => setMobileNav(!mobileNav)}
            >
              <Menu size={20} />
            </button>
            <span>{team?.name || "Your workspace"}</span>
            <span className="breadcrumb-slash">/</span>
            <strong>{project?.name || "Welcome"}</strong>
          </div>
          <span className="topbar-note">
            <span className="connection-dot" />
            Your shared workspace
          </span>
        </header>
        <div className="workspace-content">
          {team && (
            <MeetingsPanel
              teamId={teamId}
              role={team.role}
              projects={projects}
              members={members}
              request={api}
            />
          )}
          {team && (
            <TeamTools
              key={teamId}
              teamId={teamId}
              userId={user.id}
              role={team.role}
              members={members}
              request={api}
            />
          )}
          {modal === null && errorBanner}
          {inviteToken && (
            <div className="invite-banner">
              <div>
                <strong>You have a team invitation</strong>
                <p>
                  Accept it using the account with the invited email address.
                </p>
              </div>
              <button
                className="primary"
                disabled={busy}
                onClick={acceptInvite}
              >
                Join team
              </button>
              <button
                className="icon-button"
                aria-label="Dismiss invitation"
                onClick={() => {
                  setInviteToken("");
                  window.history.replaceState({}, "", "/");
                }}
              >
                <X size={18} />
              </button>
            </div>
          )}
          {!teams.length ? (
            <div className="onboarding">
              <div className="onboarding-icon">
                <Users size={30} />
              </div>
              <span className="eyebrow">
                WELCOME, {user.name.split(" ")[0].toUpperCase()}
              </span>
              <h1>
                Every great project
                <br />
                starts with a team.
              </h1>
              <p>
                Give your team a home, then invite the people
                <br />
                you’ll make things happen with.
              </p>
              {teamForm}
            </div>
          ) : !project && !boardLoading ? (
            <div className="onboarding">
              <div className="onboarding-icon">
                <Folder size={30} />
              </div>
              <h1>Your next project starts here.</h1>
              <p>
                {canManage
                  ? "Create a project to start planning together."
                  : "Ask an owner or admin to create your first project."}
              </p>
              {canManage && (
                <button className="primary" onClick={() => setModal("project")}>
                  <Plus size={18} />
                  Create project
                </button>
              )}
            </div>
          ) : (
            <>
              <section className="project-header">
                <div>
                  <div className="project-kicker">
                    <span className="project-emblem">
                      <Folder size={21} />
                    </span>
                    <span>
                      {project?.archived
                        ? "ARCHIVED PROJECT"
                        : mine
                          ? "YOUR WORK IN THIS PROJECT"
                          : "TEAM PROJECT"}
                    </span>
                  </div>
                  <h1>{project?.name || "Opening project…"}</h1>
                  <p>
                    {project?.description ||
                      "A shared plan. A clear next step."}
                  </p>
                </div>
                <div className="header-actions">
                  <div className="avatar-stack">
                    {members.slice(0, 4).map((member) => (
                      <Avatar key={member.id} name={member.name} small />
                    ))}
                    {members.length > 4 && (
                      <span className="avatar small">
                        +{members.length - 4}
                      </span>
                    )}
                  </div>
                  {canManage && (
                    <button
                      className="secondary"
                      onClick={() => {
                        setInviteUrl("");
                        setModal("invite");
                        setError("");
                      }}
                    >
                      <Users size={16} />
                      Invite people
                    </button>
                  )}
                </div>
              </section>
              <section className="project-summary">
                <div className="summary-main">
                  <span className="summary-icon">
                    <CheckCheck size={23} />
                  </span>
                  <div>
                    <strong>
                      {tasks.length
                        ? `${completed} of ${tasks.length} tasks complete`
                        : "Make your first move"}
                    </strong>
                    <span>
                      {tasks.length
                        ? completed === tasks.length
                          ? "Everything is wrapped up. Nice work, team."
                          : "Every small step moves the whole team forward."
                        : "Add a task and give your team a clear next step."}
                    </span>
                  </div>
                </div>
                <div className="progress-wrap">
                  <span>
                    {tasks.length
                      ? Math.round((completed / tasks.length) * 100)
                      : 0}
                    %
                  </span>
                  <div className="progress-track">
                    <div
                      style={{
                        width: `${tasks.length ? (completed / tasks.length) * 100 : 0}%`,
                      }}
                    />
                  </div>
                </div>
              </section>
              <div className="view-bar">
                <div className="view-tabs">
                  <button
                    className={view === "board" ? "active" : ""}
                    onClick={() => setView("board")}
                  >
                    <LayoutGrid size={17} />
                    Board
                  </button>
                  <button
                    className={view === "list" ? "active" : ""}
                    onClick={() => setView("list")}
                  >
                    <List size={18} />
                    List
                  </button>
                </div>
                <span className="refresh-note">
                  {live
                    ? "Live updates connected"
                    : "Reconnecting � refresh every 30 seconds"}
                </span>
                {canManage && project && (
                  <button
                    className="text-button"
                    onClick={() =>
                      run(async () => {
                        await api(`/projects/${projectId}`, "PATCH", {
                          archived: !project.archived,
                        });
                        setProjects((current) =>
                          current.map((p) =>
                            p.id === projectId
                              ? { ...p, archived: !p.archived }
                              : p,
                          ),
                        );
                        setNotice(
                          project.archived
                            ? "Project restored."
                            : "Project archived.",
                        );
                      })
                    }
                  >
                    {project.archived ? (
                      <RotateCcw size={15} />
                    ) : (
                      <Archive size={15} />
                    )}
                    <span>{project.archived ? "Restore" : "Archive"}</span>
                  </button>
                )}
              </div>
              <div className="toolbar">
                <div className="search-input">
                  <Search size={17} />
                  <input
                    aria-label="Search tasks"
                    placeholder="Search tasks…"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
                <div className="filters">
                  <select
                    aria-label="Filter by assignee"
                    value={assignee}
                    onChange={(event) => setAssignee(event.target.value)}
                  >
                    <option value="">All assignees</option>
                    <option value="none">Unassigned</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter by priority"
                    value={priority}
                    onChange={(event) => setPriority(event.target.value)}
                  >
                    <option value="">All priorities</option>
                    <option value="HIGH">High</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="LOW">Low</option>
                  </select>
                  <select
                    aria-label="Filter by due date"
                    value={due}
                    onChange={(event) => setDue(event.target.value)}
                  >
                    <option value="">Any due date</option>
                    <option value="today">Due today</option>
                    <option value="overdue">Overdue</option>
                    <option value="none">No due date</option>
                  </select>
                  {(query || assignee || priority || due || mine) && (
                    <button
                      className="text-button"
                      onClick={() => {
                        setQuery("");
                        setAssignee("");
                        setPriority("");
                        setDue("");
                        setMine(false);
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
                {canEdit && (
                  <button
                    className="primary new-task"
                    onClick={() => openTask()}
                  >
                    <Plus size={18} />
                    New task
                  </button>
                )}
              </div>
              {boardLoading ? (
                <div className="board-loader">
                  <LoaderCircle className="spin" />
                  Loading tasks…
                </div>
              ) : view === "board" ? (
                <div className="board">
                  {statuses.map((status) => (
                    <section
                      key={status}
                      className={`column ${status}`}
                      onDragOver={(event) => {
                        if (canEdit) event.preventDefault();
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        const task = tasks.find(
                          (t) =>
                            t.id === event.dataTransfer.getData("text/plain"),
                        );
                        if (task) void moveTask(task, status);
                      }}
                    >
                      <div className="column-heading">
                        <span>
                          <StatusIcon status={status} />
                          <h2>{statusLabels[status]}</h2>
                          <span className="column-count">
                            {filtered.filter((t) => t.status === status).length}
                          </span>
                        </span>
                        {canEdit && (
                          <button
                            className="icon-button"
                            aria-label={`Add task to ${statusLabels[status]}`}
                            onClick={() => openTask(undefined, status)}
                          >
                            <Plus size={18} />
                          </button>
                        )}
                      </div>
                      <div className="cards">
                        {filtered
                          .filter((t) => t.status === status)
                          .map((task) => (
                            <button
                              className="task-card"
                              key={task.id}
                              draggable={canEdit}
                              onDragStart={(event) =>
                                event.dataTransfer.setData(
                                  "text/plain",
                                  task.id,
                                )
                              }
                              onClick={() => openTask(task)}
                            >
                              <div className="card-top">
                                <span className={`priority ${task.priority}`}>
                                  <Flag size={11} />
                                  {task.priority.toLowerCase()}
                                </span>
                                <span className="task-number">
                                  {task.id.slice(0, 4).toUpperCase()}
                                </span>
                              </div>
                              <h3>{task.title}</h3>
                              {task.description && <p>{task.description}</p>}
                              <div className="card-bottom">
                                <span
                                  className={`due-date ${task.due_date && task.due_date < today && status !== "DONE" ? "overdue" : ""}`}
                                >
                                  <CalendarDays size={14} />
                                  {task.due_date
                                    ? dateLabel(task.due_date)
                                    : "No due date"}
                                </span>
                                {task.assignee_id ? (
                                  <Avatar
                                    name={memberName(task.assignee_id)}
                                    small
                                  />
                                ) : (
                                  <span
                                    className="unassigned"
                                    title="Unassigned"
                                  >
                                    <Users size={15} />
                                  </span>
                                )}
                              </div>
                            </button>
                          ))}
                        {!filtered.some((t) => t.status === status) && (
                          <div className="empty-column">
                            <StatusIcon status={status} />
                            <span>
                              {tasks.length && !filtered.length
                                ? "No matching tasks"
                                : status === "DONE"
                                  ? "Your wins will land here"
                                  : "Room for the next step"}
                            </span>
                          </div>
                        )}
                      </div>
                      {canEdit && (
                        <button
                          className="add-card"
                          onClick={() => openTask(undefined, status)}
                        >
                          <Plus size={17} />
                          Add task
                        </button>
                      )}
                    </section>
                  ))}
                </div>
              ) : (
                <div className="task-table">
                  <div className="table-head">
                    <span>Task</span>
                    <span>Status</span>
                    <span>Assignee</span>
                    <span>Due date</span>
                  </div>
                  {filtered.map((task) => (
                    <button
                      className="table-row"
                      key={task.id}
                      onClick={() => openTask(task)}
                    >
                      <span>
                        <span className={`priority-dot ${task.priority}`} />
                        {task.title}
                      </span>
                      <span className={`status-text ${task.status}`}>
                        <StatusIcon status={task.status} />
                        {statusLabels[task.status]}
                      </span>
                      <span>
                        {task.assignee_id && (
                          <Avatar name={memberName(task.assignee_id)} small />
                        )}
                        {memberName(task.assignee_id)}
                      </span>
                      <span>
                        {task.due_date ? dateLabel(task.due_date) : "—"}
                      </span>
                    </button>
                  ))}
                  {!filtered.length && (
                    <div className="empty-list">No tasks match this view.</div>
                  )}
                </div>
              )}
              <div className="board-footer">
                <span>
                  {filtered.length} {filtered.length === 1 ? "task" : "tasks"}
                  {mine ? " assigned to you" : " in view"}
                </span>
                <span>
                  {team?.role === "VIEWER"
                    ? "You have view-only access"
                    : project?.archived
                      ? "Restore this project to make changes"
                      : "Open a card to see the details"}
                </span>
              </div>
            </>
          )}
        </div>
      </main>
      {notice && (
        <div className="toast" role="status">
          <CircleCheck size={18} />
          {notice}
        </div>
      )}
      {modal === "team" && (
        <Modal title="Create a team" onClose={closeModal}>
          {errorBanner}
          {teamForm}
        </Modal>
      )}
      {modal === "project" && (
        <Modal title="Create a project" onClose={closeModal}>
          {errorBanner}
          <form className="form-stack" onSubmit={createProject}>
            <label>
              Project name
              <input
                name="name"
                required
                maxLength={100}
                autoFocus
                placeholder="e.g. Spring festival"
              />
            </label>
            <label>
              Description
              <textarea
                name="description"
                maxLength={2000}
                rows={3}
                placeholder="What are we working toward?"
              />
            </label>
            <button className="primary" disabled={busy}>
              {busy ? "Creating…" : "Create project"}
            </button>
          </form>
        </Modal>
      )}
      {modal === "invite" && (
        <Modal title="Bring your people together" onClose={closeModal}>
          {errorBanner}
          {inviteUrl ? (
            <div className="form-stack">
              <div className="invite-success">
                <CircleCheck size={30} />
                <h3>Your invitation is ready</h3>
                <p>
                  Share this link with <strong>{inviteEmail}</strong>. They can
                  accept it within 7 days using that email address.
                </p>
              </div>
              <label>
                Invite link
                <input
                  readOnly
                  value={inviteUrl}
                  onFocus={(event) => event.target.select()}
                />
              </label>
              <button
                className="primary"
                onClick={() =>
                  run(async () => {
                    await navigator.clipboard.writeText(inviteUrl);
                    setNotice("Invite link copied.");
                  })
                }
              >
                <Copy size={17} />
                Copy invite link
              </button>
              <button
                className="text-button centered"
                onClick={() => setInviteUrl("")}
              >
                Invite another person
              </button>
            </div>
          ) : (
            <form className="form-stack" onSubmit={createInvite}>
              <p className="modal-description">
                Create a personal invite link and share it with your teammate.
              </p>
              <label>
                Email address
                <input
                  name="email"
                  type="email"
                  required
                  autoFocus
                  placeholder="teammate@example.com"
                />
              </label>
              <label>
                Team role
                <select name="role" defaultValue="MEMBER">
                  <option value="MEMBER">Member · create and edit tasks</option>
                  <option value="VIEWER">
                    Viewer · read projects and comments
                  </option>
                  {team?.role === "OWNER" && (
                    <option value="ADMIN">
                      Admin · manage projects and invites
                    </option>
                  )}
                </select>
              </label>
              <button className="primary" disabled={busy}>
                {busy ? "Creating…" : "Create invite link"}
              </button>
            </form>
          )}
        </Modal>
      )}
      {modal === "members" && (
        <Modal title="Your team" onClose={closeModal}>
          {errorBanner}
          <p className="modal-description">
            {members.length} {members.length === 1 ? "person" : "people"} in{" "}
            {team?.name}
          </p>
          <div className="member-list">
            {members.map((member) => (
              <div className="member-row" key={member.id}>
                <Avatar name={member.name} />
                <div>
                  <strong>
                    {member.name}
                    {member.id === user.id ? " (you)" : ""}
                  </strong>
                  <span>{member.email}</span>
                </div>
                {team?.role === "OWNER" && member.role !== "OWNER" ? (
                  <>
                    <select
                      aria-label={`Role for ${member.name}`}
                      value={member.role}
                      disabled={busy}
                      onChange={(event) =>
                        run(async () => {
                          await api(
                            `/teams/${teamId}/members/${member.id}`,
                            "PATCH",
                            { role: event.target.value },
                          );
                          setMembers(
                            await api<Member[]>(`/teams/${teamId}/members`),
                          );
                        })
                      }
                    >
                      <option value="ADMIN">Admin</option>
                      <option value="MEMBER">Member</option>
                      <option value="VIEWER">Viewer</option>
                    </select>
                    <button
                      className="icon-button danger"
                      aria-label={`Remove ${member.name}`}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Remove ${member.name} from this team? Their tasks will become unassigned.`,
                          )
                        )
                          void run(async () => {
                            await api(
                              `/teams/${teamId}/members/${member.id}`,
                              "DELETE",
                            );
                            setMembers(
                              await api<Member[]>(`/teams/${teamId}/members`),
                            );
                            if (projectId)
                              setTasks(
                                await api<Task[]>(
                                  `/projects/${projectId}/tasks`,
                                ),
                              );
                          });
                      }}
                    >
                      <X size={17} />
                    </button>
                  </>
                ) : (
                  <span className="role-label">
                    {member.role.toLowerCase()}
                  </span>
                )}
              </div>
            ))}
          </div>
          {canManage && (
            <button
              className="primary"
              onClick={() => {
                setInviteUrl("");
                setModal("invite");
              }}
            >
              <Plus size={17} />
              Invite a teammate
            </button>
          )}
        </Modal>
      )}
      {modal === "task" && (
        <Modal
          title={selected ? "Task details" : "A new step forward"}
          onClose={closeModal}
          wide
        >
          {errorBanner}
          {conflict && (
            <div className="conflict">
              <strong>This task has changed. Review the latest values.</strong>
              <dl>
                {editableFields
                  .filter((key) => selected && selected[key] !== conflict[key])
                  .map((key) => (
                    <div key={key}>
                      <dt>{key.replaceAll("_", " ")}</dt>
                      <dd>
                        {key === "assignee_id"
                          ? memberName(conflict[key])
                          : String(conflict[key] || "Empty")}
                      </dd>
                    </div>
                  ))}
              </dl>
              <div className="button-row">
                <button
                  className="secondary"
                  onClick={() => {
                    setSelected(conflict);
                    setDraft({
                      title: conflict.title,
                      description: conflict.description,
                      priority: conflict.priority,
                      status: conflict.status,
                      assignee_id: conflict.assignee_id,
                      due_date: conflict.due_date,
                    });
                    setConflict(null);
                    setError("");
                  }}
                >
                  Use latest version
                </button>
                <button
                  className="secondary"
                  onClick={() => {
                    const changes = Object.fromEntries(
                      editableFields
                        .filter(
                          (key) => selected && draft[key] !== selected[key],
                        )
                        .map((key) => [key, draft[key]]),
                    );
                    setDraft({
                      title: conflict.title,
                      description: conflict.description,
                      priority: conflict.priority,
                      status: conflict.status,
                      assignee_id: conflict.assignee_id,
                      due_date: conflict.due_date,
                      ...changes,
                    });
                    setSelected(conflict);
                    setConflict(null);
                    setError("");
                  }}
                >
                  Keep my edits for review
                </button>
              </div>
              <small>Review the fields below before saving again.</small>
            </div>
          )}
          <form className="form-stack task-form" onSubmit={saveTask}>
            <label>
              Task name
              <input
                className="task-title-input"
                value={draft.title}
                onChange={(event) =>
                  setDraft({ ...draft, title: event.target.value })
                }
                required
                maxLength={200}
                autoFocus
                readOnly={!canEdit}
                placeholder="What needs to happen?"
              />
            </label>
            <label>
              Description
              <textarea
                value={draft.description}
                onChange={(event) =>
                  setDraft({ ...draft, description: event.target.value })
                }
                maxLength={10000}
                rows={3}
                readOnly={!canEdit}
                placeholder="Add the details your team needs…"
              />
            </label>
            <div className="field-grid">
              <label>
                Status
                <select
                  value={draft.status}
                  disabled={!canEdit}
                  onChange={(event) =>
                    setDraft({ ...draft, status: event.target.value as Status })
                  }
                >
                  {statuses.map((status) => (
                    <option key={status} value={status}>
                      {statusLabels[status]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Assignee
                <select
                  value={draft.assignee_id || ""}
                  disabled={!canEdit}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      assignee_id: event.target.value || null,
                    })
                  }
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
                Priority
                <select
                  value={draft.priority}
                  disabled={!canEdit}
                  onChange={(event) =>
                    setDraft({ ...draft, priority: event.target.value })
                  }
                >
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                </select>
              </label>
              <label>
                Due date
                <input
                  type="date"
                  value={draft.due_date || ""}
                  readOnly={!canEdit}
                  onChange={(event) =>
                    setDraft({ ...draft, due_date: event.target.value || null })
                  }
                />
              </label>
            </div>
            {canEdit && (
              <div className="task-actions">
                {selected && (
                  <button
                    type="button"
                    className="text-button danger"
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 size={16} />
                    Delete task
                  </button>
                )}
                <button className="primary" disabled={busy || !!conflict}>
                  {busy ? "Saving…" : selected ? "Save changes" : "Create task"}
                </button>
              </div>
            )}
          </form>
          {confirmDelete && (
            <div className="delete-confirm">
              <span>Delete this task? Its history will be retained.</span>
              <button
                className="secondary"
                onClick={() => setConfirmDelete(false)}
              >
                Keep task
              </button>
              <button
                className="danger-button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    if (!selected) return;
                    await api(
                      `/tasks/${selected.id}?version=${selected.version}`,
                      "DELETE",
                    );
                    setTasks((current) =>
                      current.filter((t) => t.id !== selected.id),
                    );
                    setModal(null);
                    setNotice("Task deleted.");
                  })
                }
              >
                Delete
              </button>
            </div>
          )}
          {selected && (
            <section className="task-discussion">
              <TaskLinks
                task={selected}
                tasks={tasks}
                canEdit={canEdit}
                request={api}
                onChange={(updated) => {
                  setSelected(updated);
                  setTasks((current) =>
                    current.map((t) => (t.id === updated.id ? updated : t)),
                  );
                }}
              />
              <div className="detail-tabs">
                <button
                  className={detailTab === "comments" ? "active" : ""}
                  onClick={() => setDetailTab("comments")}
                >
                  <MessageSquare size={16} />
                  Comments {detail?.comments.length || ""}
                </button>
                <button
                  className={detailTab === "activity" ? "active" : ""}
                  onClick={() => setDetailTab("activity")}
                >
                  <Clock3 size={16} />
                  Activity
                </button>
              </div>
              {detailTab === "comments" ? (
                <>
                  <div className="comments">
                    {detail?.comments.map((c) => (
                      <div className="comment" key={c.id}>
                        <Avatar name={c.author} small />
                        <div>
                          <strong>{c.author}</strong>
                          <time>{timestamp(c.created_at)}</time>
                          <p>{c.body}</p>
                        </div>
                      </div>
                    ))}
                    {detail && !detail.comments.length && (
                      <p className="quiet-empty">
                        A question, an update, a little context. Start the
                        conversation.
                      </p>
                    )}
                  </div>
                  {canEdit && (
                    <form className="comment-form" onSubmit={addComment}>
                      <textarea
                        aria-label="Write a comment"
                        required
                        maxLength={5000}
                        placeholder="Share an update with your team…"
                        value={comment}
                        onChange={(event) => setComment(event.target.value)}
                      />
                      <button
                        className="primary"
                        disabled={busy || !comment.trim()}
                      >
                        Post comment
                      </button>
                    </form>
                  )}
                </>
              ) : (
                <div className="history">
                  {detail?.history.map((h) => (
                    <div key={h.id}>
                      <span className="history-icon">
                        <Clock3 size={14} />
                      </span>
                      <div>
                        <p>
                          <strong>{h.actor}</strong> {h.event} this task
                        </p>
                        {h.old_value &&
                          editableFields
                            .filter(
                              (key) => h.old_value?.[key] !== h.new_value[key],
                            )
                            .map((key) => (
                              <p className="history-change" key={key}>
                                {key.replaceAll("_", " ")} ·{" "}
                                {key === "assignee_id"
                                  ? memberName(h.old_value?.[key] || null)
                                  : String(h.old_value?.[key] || "empty")}{" "}
                                →{" "}
                                {key === "assignee_id"
                                  ? memberName(h.new_value[key])
                                  : String(h.new_value[key] || "empty")}
                              </p>
                            ))}
                        <time>{timestamp(h.created_at)}</time>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </Modal>
      )}
    </div>
  );
}
