import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Home from "../app/page";

const person = { id: "owner", name: "Alex", email: "alex@example.com" };
const teammate = {
  id: "priya",
  name: "Priya",
  email: "priya@example.com",
  role: "MEMBER",
};
let role: string;
let task: Record<string, unknown>;
let conflict: boolean;
let patches: Record<string, unknown>[];

beforeEach(() => {
  role = "OWNER";
  conflict = false;
  patches = [];
  task = {
    id: "room",
    project_id: "event",
    title: "Book the room",
    description: "Confirm the venue",
    assignee_id: null,
    priority: "MEDIUM",
    status: "TO_DO",
    due_date: null,
    version: 1,
    created_at: 1,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace("/api", "");
      const method = init?.method || "GET";
      let result: unknown;
      if (path === "/me") result = person;
      else if (path === "/teams")
        result = [{ id: "team", name: "Event team", role }];
      else if (path.endsWith("/members"))
        result = [{ ...person, role }, teammate];
      else if (path.endsWith("/projects") && method === "POST")
        result = {
          id: "new-project",
          ...JSON.parse(String(init?.body)),
          archived: false,
        };
      else if (path.endsWith("/invites") && method === "POST")
        result = {
          url: "http://localhost:3000/?invite=test-token",
          email: JSON.parse(String(init?.body)).email,
        };
      else if (path.endsWith("/projects"))
        result = [
          {
            id: "event",
            name: "College event",
            description: "Our next event",
            archived: false,
          },
        ];
      else if (
        ["/calendar", "/notifications", "/dependencies"].some((suffix) =>
          path.endsWith(suffix),
        )
      )
        result = [];
      else if (path.endsWith("/follow")) result = { following: false };
      else if (path.endsWith("/tasks")) result = [task];
      else if (path === "/tasks/room" && method === "PATCH") {
        const body = JSON.parse(String(init?.body));
        patches.push(body);
        if (conflict) {
          conflict = false;
          task = { ...task, status: "IN_PROGRESS", version: 2 };
          return new Response(
            JSON.stringify({
              detail: { message: "Someone changed this task.", latest: task },
            }),
            { status: 409 },
          );
        }
        task = { ...task, ...body, version: Number(body.version) + 1 };
        result = task;
      } else if (path === "/tasks/room")
        result = { ...task, comments: [], history: [] };
      else throw new Error(`Unexpected API call ${method} ${path}`);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});

describe("Task board interactions", () => {
  it("creates a project and selects its board", async () => {
    const user = userEvent.setup();
    render(<Home />);
    await user.click(
      await screen.findByRole("button", { name: "Create project" }),
    );
    const dialog = screen.getByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("Project name"),
      "Website launch",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Create project" }),
    );
    await screen.findByText("Project created.");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Website launch" }),
    ).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      "/api/teams/team/projects",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ name: "Website launch", description: "" }),
      }),
    );
  });

  it("creates a shareable member invitation", async () => {
    const user = userEvent.setup();
    render(<Home />);
    await user.click(
      await screen.findByRole("button", { name: "Invite people" }),
    );
    const dialog = screen.getByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("Email address"),
      "new@example.com",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Create invite link" }),
    );
    await screen.findByText("Your invitation is ready");
    expect(within(dialog).getByLabelText("Invite link")).toHaveValue(
      "http://localhost:3000/?invite=test-token",
    );
    expect(fetch).toHaveBeenCalledWith(
      "/api/teams/team/invites",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ email: "new@example.com", role: "MEMBER" }),
      }),
    );
  });

  it("assigns a task to a teammate and moves it to Done through the task form", async () => {
    const user = userEvent.setup();
    render(<Home />);
    await user.click(
      await screen.findByRole("button", { name: /Book the room/ }),
    );
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(
      within(dialog).getByLabelText("Assignee"),
      "priya",
    );
    await user.selectOptions(within(dialog).getByLabelText("Status"), "DONE");
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(patches[0]).toEqual({
      assignee_id: "priya",
      status: "DONE",
      version: 1,
    });
    expect(screen.getByText("1 of 1 tasks complete")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Book the room/ }),
    ).toHaveTextContent("P");
  });

  it("preserves a draft after a conflict and merges it after explicit review", async () => {
    const user = userEvent.setup();
    render(<Home />);
    await user.click(
      await screen.findByRole("button", { name: /Book the room/ }),
    );
    const dialog = screen.getByRole("dialog");
    const title = within(dialog).getByLabelText("Task name");
    await user.clear(title);
    await user.type(title, "Book the main hall");
    conflict = true;
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    await screen.findByText("This task has changed. Review the latest values.");
    expect(title).toHaveValue("Book the main hall");
    expect(
      within(dialog).getByRole("button", { name: "Save changes" }),
    ).toBeDisabled();
    await user.click(
      within(dialog).getByRole("button", { name: "Keep my edits for review" }),
    );
    expect(title).toHaveValue("Book the main hall");
    expect(within(dialog).getByLabelText("Status")).toHaveValue("IN_PROGRESS");
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(patches[1]).toEqual({ title: "Book the main hall", version: 2 });
  });

  it("gives viewers read-only task details", async () => {
    role = "VIEWER";
    const user = userEvent.setup();
    render(<Home />);
    await user.click(
      await screen.findByRole("button", { name: /Book the room/ }),
    );
    const dialog = screen.getByRole("dialog");
    expect(
      screen.queryByRole("button", { name: "New task" }),
    ).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Status")).toBeDisabled();
    expect(within(dialog).getByLabelText("Task name")).toHaveAttribute(
      "readonly",
    );
    expect(
      within(dialog).queryByRole("button", { name: "Save changes" }),
    ).not.toBeInTheDocument();
  });
});
