import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TeamTools, TaskLinks } from "../app/team-tools";

describe("Team collaboration", () => {
  it("adds a meeting in local time and marks a notification read", async () => {
    const user = userEvent.setup();
    const notices = [
      {
        id: "n",
        message: "Priya assigned you a task.",
        read: false,
        created_at: 1,
        task_id: "t",
      },
    ];
    let events: unknown[] = [];
    const request = vi.fn(
      async (path: string, method?: string, body?: unknown): Promise<any> => {
        if (path.endsWith("/calendar") && method === "POST") {
          events = [{ id: "e", user_id: "me", ...(body as object) }];
          return { id: "e" };
        }
        if (path.endsWith("/calendar")) return events;
        if (path.endsWith("/notifications")) return notices;
        if (path.endsWith("/read")) {
          notices[0].read = true;
          return { ok: true };
        }
        throw Error(path);
      },
    );
    render(
      <TeamTools
        teamId="team"
        userId="me"
        role="OWNER"
        members={[{ id: "me", name: "Alex" }]}
        request={request}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Shared calendar" }));
    await user.type(screen.getByLabelText("Event title"), "Launch planning");
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-15`;
    fireEvent.change(screen.getByLabelText("Starts"), {
      target: { value: date + "T10:00" },
    });
    fireEvent.change(screen.getByLabelText("Ends"), {
      target: { value: date + "T11:00" },
    });
    await user.click(screen.getByRole("button", { name: "Add event" }));
    await screen.findByText("Launch planning");
    expect(request).toHaveBeenCalledWith("/teams/team/calendar", "POST", {
      title: "Launch planning",
      kind: "MEETING",
      starts_at: new Date(date + "T10:00").toISOString(),
      ends_at: new Date(date + "T11:00").toISOString(),
    });
    await user.click(screen.getByRole("button", { name: "Notifications (1)" }));
    await user.click(screen.getByRole("button", { name: "Mark read" }));
    await screen.findByRole("button", { name: "Notifications (0)" });
  });

  it("adds a blocker and follows task updates", async () => {
    const user = userEvent.setup();
    const task = {
      id: "second",
      title: "Send invites",
      status: "TO_DO",
      version: 1,
    };
    const blocker = {
      id: "first",
      title: "Book venue",
      status: "TO_DO",
      version: 1,
    };
    let links: unknown[] = [];
    let following = false;
    const request = vi.fn(
      async (path: string, method?: string): Promise<any> => {
        if (path.endsWith("/dependencies") && method === "POST") {
          links = [blocker];
          return { ...task, version: 2 };
        }
        if (path.endsWith("/dependencies")) return links;
        if (method === "PUT") following = true;
        return { following };
      },
    );
    const onChange = vi.fn();
    render(
      <TaskLinks
        task={task}
        tasks={[task, blocker]}
        canEdit
        request={request}
        onChange={onChange}
      />,
    );
    await user.selectOptions(screen.getByLabelText("Choose blocker"), "first");
    await user.click(screen.getByRole("button", { name: "Add blocker" }));
    await screen.findByText("○ Book venue");
    expect(request).toHaveBeenCalledWith("/tasks/second/dependencies", "POST", {
      blocked_by_id: "first",
      version: 1,
    });
    expect(onChange).toHaveBeenCalledWith({ ...task, version: 2 });
    await user.click(
      screen.getByRole("button", { name: "Follow task updates" }),
    );
    await screen.findByRole("button", { name: "Unfollow task" });
  });

  it("refreshes the calendar and notifications when a live update arrives", async () => {
    const request = vi.fn(async (): Promise<any> => []);
    render(
      <TeamTools
        teamId="team"
        userId="me"
        role="VIEWER"
        members={[]}
        request={request}
      />,
    );
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    fireEvent(window, new Event("teamos-update"));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
    await userEvent.click(
      screen.getByRole("button", { name: "Shared calendar" }),
    );
    expect(
      screen.queryByRole("button", { name: "Add event" }),
    ).not.toBeInTheDocument();
  });
});
