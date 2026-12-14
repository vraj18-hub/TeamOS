import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MeetingsPanel } from "../app/meetings-panel";

describe("Meeting AI review", () => {
  it("saves notes and only creates a task after approval", async () => {
    const user = userEvent.setup();
    let meetings: any[] = [];
    const requests: any[] = [];
    const request = vi.fn(
      async (path: string, method?: string, body?: unknown): Promise<any> => {
        requests.push({ path, method, body });
        if (path.endsWith("/meetings") && method === "POST") {
          const item = {
            id: "meeting",
            title: (body as any).title,
            transcript: "",
            summary: "",
            event_id: null,
            suggestions: [],
          };
          meetings = [item];
          return item;
        }
        if (path.endsWith("/meetings")) return meetings;
        if (path.endsWith("/transcript")) {
          meetings[0].transcript = (body as any).transcript;
          return meetings[0];
        }
        if (path.endsWith("/analyze")) {
          meetings[0].summary = "Launch agreed.";
          meetings[0].suggestions = [
            {
              id: "s",
              title: "Build page",
              description: "Create launch page",
              assignee_id: null,
              due_date: null,
              state: "PENDING",
              task_id: null,
            },
          ];
          return meetings[0];
        }
        if (path.endsWith("/accept")) {
          meetings[0].suggestions[0].state = "ACCEPTED";
          return { id: "task" };
        }
        throw Error(path);
      },
    );
    render(
      <MeetingsPanel
        teamId="team"
        role="OWNER"
        projects={[{ id: "project", name: "Website", archived: false }]}
        members={[]}
        request={request}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Meeting AI" }));
    await user.type(screen.getByLabelText("Meeting title"), "Planning");
    await user.click(screen.getByRole("button", { name: "Create meeting" }));
    await screen.findByRole("heading", { name: "Planning" });
    await user.type(
      screen.getByLabelText("Transcript"),
      "We will build the launch page.",
    );
    await user.click(screen.getByRole("button", { name: "Save transcript" }));
    await screen.findByRole("button", { name: "Generate AI notes" });
    await user.click(screen.getByRole("button", { name: "Generate AI notes" }));
    await screen.findByText("Launch agreed.");
    expect(requests.some((r) => r.path.endsWith("/accept"))).toBe(false);
    await user.selectOptions(screen.getByLabelText("Project"), "project");
    await user.click(screen.getByRole("button", { name: "Add task" }));
    expect(await screen.findByText(/accepted/)).toBeInTheDocument();
    expect(
      requests.find((r) => r.path.endsWith("/accept")).body.project_id,
    ).toBe("project");
  });
});
