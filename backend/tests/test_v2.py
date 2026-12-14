import asyncio
import json
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from test_flows import database, workspace, account, join
from app.models import LoginSession, User
from app.main import COOKIE, digest
from app import v2


def new_task(owner, project, title):
    response = owner.post(f"/api/projects/{project['id']}/tasks", json={"title": title})
    assert response.status_code == 201, response.text
    return response.json()


def test_dependency_chain_completion_and_history(workspace):
    owner, _, _, project, first = workspace
    second = new_task(owner, project, "Publish invitations")
    path = f"/api/tasks/{second['id']}"
    response = owner.post(
        path + "/dependencies", json={"blocked_by_id": first["id"], "version": 1}
    )
    assert response.status_code == 200, response.text
    assert response.json()["version"] == 2
    assert owner.patch(path, json={"version": 2, "status": "DONE"}).status_code == 409
    assert owner.delete(f"/api/tasks/{first['id']}?version=1").status_code == 409
    assert (
        owner.post(
            f"/api/tasks/{first['id']}/dependencies",
            json={"blocked_by_id": second["id"], "version": 1},
        ).status_code
        == 409
    )
    assert (
        owner.patch(
            f"/api/tasks/{first['id']}", json={"version": 1, "status": "DONE"}
        ).status_code
        == 200
    )
    assert owner.patch(path, json={"version": 2, "status": "DONE"}).status_code == 200
    assert owner.get(path).json()["history"][1]["new_value"]["blockers"] == [
        first["id"]
    ]
    assert (
        owner.delete(path + f"/dependencies/{first['id']}?version=3").status_code == 200
    )
    assert owner.get(path + "/dependencies").json() == []


def test_dependency_validation_and_permissions(workspace):
    owner, _, team, project, task = workspace
    viewer, _, _ = join(owner, team, "viewer", "VIEWER")
    second = new_task(owner, project, "Second")
    other_project = owner.post(
        f"/api/teams/{team['id']}/projects", json={"name": "Other"}
    ).json()
    other = new_task(owner, other_project, "Unrelated")
    path = f"/api/tasks/{task['id']}/dependencies"
    assert (
        viewer.post(
            path, json={"blocked_by_id": second["id"], "version": 1}
        ).status_code
        == 403
    )
    assert (
        owner.post(path, json={"blocked_by_id": task["id"], "version": 1}).status_code
        == 409
    )
    assert (
        owner.post(path, json={"blocked_by_id": other["id"], "version": 1}).status_code
        == 422
    )
    assert (
        owner.post(
            path, json={"blocked_by_id": second["id"], "version": 99}
        ).status_code
        == 409
    )
    assert (
        owner.post(path, json={"blocked_by_id": second["id"], "version": 1}).status_code
        == 200
    )
    assert (
        owner.post(path, json={"blocked_by_id": second["id"], "version": 2}).status_code
        == 409
    )


def test_simultaneous_links_cannot_create_cycle(workspace):
    owner, _, team, project, first = workspace
    member, _, _ = join(owner, team, "priya")
    second = new_task(owner, project, "Second")

    def link(args):
        client, task, blocker = args
        return client.post(
            f"/api/tasks/{task['id']}/dependencies",
            json={"blocked_by_id": blocker["id"], "version": 1},
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(
            executor.map(link, [(owner, first, second), (member, second, first)])
        ) == [200, 409]


def test_shared_calendar_validation_deadlines_and_permissions(workspace):
    owner, _, team, _, task = workspace
    member, _, _ = join(owner, team, "priya")
    viewer, _, _ = join(owner, team, "viewer", "VIEWER")
    path = f"/api/teams/{team['id']}/calendar"
    data = {
        "title": "Planning",
        "kind": "MEETING",
        "starts_at": "2026-12-20T10:00:00+05:30",
        "ends_at": "2026-12-20T11:00:00+05:30",
    }
    response = member.post(path, json=data)
    assert response.status_code == 201, response.text
    event_id = response.json()["id"]
    assert viewer.get(path).json()[0]["starts_at"] == "2026-12-20T04:30:00+00:00"
    assert viewer.post(path, json=data).status_code == 403
    assert (
        owner.post(path, json={**data, "ends_at": data["starts_at"]}).status_code == 422
    )
    assert (
        owner.post(path, json={**data, "starts_at": "2026-12-20T10:00:00"}).status_code
        == 422
    )
    leave = member.post(path, json={**data, "kind": "LEAVE"}).json()["id"]
    assert owner.delete(path + "/" + leave).status_code == 403
    assert member.delete(path + "/" + leave).status_code == 200
    assert owner.delete(path + "/" + event_id).status_code == 200
    owner.patch(
        f"/api/tasks/{task['id']}", json={"version": 1, "due_date": "2026-12-22"}
    )
    assert viewer.get(path).json()[0]["kind"] == "DEADLINE"
    stranger, _ = account("outsider")
    assert stranger.get(path).status_code == 404


def test_notifications_assignment_mentions_following_and_privacy(workspace):
    owner, _, team, _, task = workspace
    member, person, _ = join(owner, team, "priya")
    stranger, stranger_user = account("outsider")
    task_path = f"/api/tasks/{task['id']}"
    path = f"/api/teams/{team['id']}/notifications"
    owner.patch(task_path, json={"version": 1, "assignee_id": person["id"]})
    notices = member.get(path).json()
    assert len(notices) == 1 and "assigned" in notices[0]["message"]
    notification_id = notices[0]["id"]
    assert owner.patch(f"/api/notifications/{notification_id}/read").status_code == 404
    assert member.patch(f"/api/notifications/{notification_id}/read").status_code == 200
    assert member.get(path).json()[0]["read"]
    assert stranger.get(path).status_code == 404
    assert member.put(task_path + "/follow").json()["following"]
    owner.patch(
        task_path, json={"version": 2, "status": "IN_PROGRESS", "assignee_id": None}
    )
    assert len(member.get(path).json()) == 2
    owner.post(
        task_path + "/comments",
        json={"body": f"Please check @priya@example.com and @{stranger_user['email']}"},
    )
    assert len(member.get(path).json()) == 3
    assert owner.get(path).json() == []
    assert not member.delete(task_path + "/follow").json()["following"]
    owner.patch(task_path, json={"version": 3, "status": "DONE"})
    assert len(member.get(path).json()) == 3


def test_event_stream_emits_change_and_revokes_session(
    workspace, database, monkeypatch
):
    owner, person, team, _, task = workspace
    monkeypatch.setattr(v2, "SessionLocal", database)
    cookie = owner.cookies.get(COOKIE)

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    request = Request(
        {"type": "http", "headers": [(b"cookie", f"{COOKIE}={cookie}".encode())]},
        receive=receive,
    )
    with database() as session:
        response = v2.events(
            team["id"], request, session, session.get(User, person["id"])
        )

    async def consume():
        iterator = response.body_iterator
        first = await anext(iterator)
        assert first.startswith("data: ")
        owner.patch(
            f"/api/tasks/{task['id']}", json={"version": 1, "title": "Updated title"}
        )
        changed = await anext(iterator)
        assert changed.startswith("data: ") and first != changed
        with database() as session:
            session.delete(session.get(LoginSession, digest(cookie)))
            session.commit()
        assert "event: revoked" in await anext(iterator)
        await iterator.aclose()

    asyncio.run(consume())


def test_revision_tracks_comments_members_calendar_and_reads(workspace, database):
    owner, person, team, _, task = workspace

    def revision():
        with database() as session:
            return v2.team_revision(session, team["id"], person["id"])

    before = revision()
    member, member_user, _ = join(owner, team, "priya")
    assert revision() != before
    before = revision()
    member.post(
        f"/api/tasks/{task['id']}/comments",
        json={"body": "@owner@example.com please review"},
    )
    assert revision() != before
    before = revision()
    notice = owner.get(f"/api/teams/{team['id']}/notifications").json()[0]
    owner.patch(f"/api/notifications/{notice['id']}/read")
    assert revision() != before
    before = revision()
    owner.post(
        f"/api/teams/{team['id']}/calendar",
        json={
            "title": "Meeting",
            "kind": "MEETING",
            "starts_at": "2026-12-20T10:00:00Z",
            "ends_at": "2026-12-20T11:00:00Z",
        },
    )
    assert revision() != before
