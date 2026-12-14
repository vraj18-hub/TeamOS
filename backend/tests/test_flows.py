from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlparse, parse_qs

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text
from sqlalchemy.exc import DatabaseError
from sqlalchemy.orm import sessionmaker

from app.database import get_db
from app.main import app
from app.models import Activity, Invite, Task


@pytest.fixture
def database(tmp_path):
    engine = create_engine(
        f"sqlite:///{(tmp_path / 'test.db').as_posix()}",
        connect_args={"check_same_thread": False, "timeout": 20},
    )
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    with engine.connect() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "head")
    factory = sessionmaker(engine, expire_on_commit=False)

    def override():
        with factory() as session:
            yield session

    app.dependency_overrides[get_db] = override
    yield factory
    app.dependency_overrides.clear()
    engine.dispose()


def account(name):
    client = TestClient(app)
    response = client.post(
        "/api/auth/signup",
        json={
            "name": name,
            "email": f"{name}@example.com",
            "password": "test-password-123",
        },
    )
    assert response.status_code == 201, response.text
    return client, response.json()


@pytest.fixture
def workspace(database):
    owner, user = account("owner")
    team = owner.post("/api/teams", json={"name": "Event team"}).json()
    project = owner.post(
        f"/api/teams/{team['id']}/projects", json={"name": "College event"}
    ).json()
    task = owner.post(
        f"/api/projects/{project['id']}/tasks", json={"title": "Book the room"}
    ).json()
    return owner, user, team, project, task


def join(owner, team, name, role="MEMBER"):
    client, user = account(name)
    result = owner.post(
        f"/api/teams/{team['id']}/invites", json={"email": user["email"], "role": role}
    )
    assert result.status_code == 201, result.text
    token = parse_qs(urlparse(result.json()["url"]).query)["invite"][0]
    result = client.post("/api/invites/accept", json={"token": token})
    assert result.status_code == 200, result.text
    return client, user, token


def test_full_teammate_flow(workspace):
    owner, _, team, project, task = workspace
    member, person, _ = join(owner, team, "priya")
    assigned = owner.patch(
        f"/api/tasks/{task['id']}", json={"version": 1, "assignee_id": person["id"]}
    )
    assert assigned.status_code == 200
    assert (
        member.get(f"/api/projects/{project['id']}/tasks").json()[0]["assignee_id"]
        == person["id"]
    )
    done = member.patch(
        f"/api/tasks/{task['id']}", json={"version": 2, "status": "DONE"}
    )
    assert done.status_code == 200
    assert (
        member.post(
            f"/api/tasks/{task['id']}/comments",
            json={"body": "Room confirmed for Friday!"},
        ).status_code
        == 201
    )
    detail = owner.get(f"/api/tasks/{task['id']}").json()
    assert detail["status"] == "DONE"
    assert detail["comments"][0]["author"] == "priya"
    assert len(detail["history"]) == 3
    assert detail["history"][-1]["new_value"]["status"] == "DONE"


def test_two_edits_have_one_winner(workspace, database):
    owner, _, team, _, task = workspace
    member, _, _ = join(owner, team, "priya")

    def edit(pair):
        client, title = pair
        return client.patch(
            f"/api/tasks/{task['id']}", json={"version": 1, "title": title}
        )

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(
            executor.map(
                edit, [(owner, "Thursday booking"), (member, "Saturday booking")]
            )
        )
    assert sorted(r.status_code for r in responses) == [200, 409]
    conflict = next(r for r in responses if r.status_code == 409)
    winner = next(r for r in responses if r.status_code == 200)
    assert conflict.json()["detail"]["latest"]["title"] == winner.json()["title"]
    assert len(owner.get(f"/api/tasks/{task['id']}").json()["history"]) == 2


def test_cross_team_access_and_assignment_are_rejected(workspace):
    owner, _, team, project, task = workspace
    stranger, stranger_user = account("stranger")
    for path in [
        f"/api/tasks/{task['id']}",
        f"/api/projects/{project['id']}/tasks",
        f"/api/teams/{team['id']}/members",
    ]:
        assert stranger.get(path).status_code == 404
    assert (
        stranger.patch(
            f"/api/tasks/{task['id']}", json={"version": 1, "title": "Wrong"}
        ).status_code
        == 404
    )
    assert (
        owner.patch(
            f"/api/tasks/{task['id']}",
            json={"version": 1, "assignee_id": stranger_user["id"]},
        ).status_code
        == 422
    )


def test_viewer_cannot_write(workspace):
    owner, _, team, project, task = workspace
    viewer, _, _ = join(owner, team, "viewer", "VIEWER")
    assert viewer.get(f"/api/tasks/{task['id']}").status_code == 200
    assert (
        viewer.patch(
            f"/api/tasks/{task['id']}", json={"version": 1, "status": "DONE"}
        ).status_code
        == 403
    )
    assert (
        viewer.post(
            f"/api/projects/{project['id']}/tasks", json={"title": "No"}
        ).status_code
        == 403
    )
    assert (
        viewer.post(
            f"/api/tasks/{task['id']}/comments", json={"body": "No"}
        ).status_code
        == 403
    )
    assert (
        viewer.post(
            f"/api/teams/{team['id']}/invites", json={"email": "x@example.com"}
        ).status_code
        == 403
    )


def test_invites_are_email_bound_expire_and_single_use(workspace, database):
    owner, _, team, _, _ = workspace
    priya, _, token = join(owner, team, "priya")
    assert priya.post("/api/invites/accept", json={"token": token}).status_code == 409
    other, user = account("other")
    result = owner.post(
        f"/api/teams/{team['id']}/invites", json={"email": user["email"]}
    ).json()
    token = parse_qs(urlparse(result["url"]).query)["invite"][0]
    assert priya.post("/api/invites/accept", json={"token": token}).status_code == 403
    with database() as session:
        invite = session.scalar(select(Invite).where(Invite.email == user["email"]))
        invite.expires_at = 1
        session.commit()
    assert other.post("/api/invites/accept", json={"token": token}).status_code == 410


def test_remove_member_unassigns_and_invalidates_old_edit(workspace):
    owner, _, team, _, task = workspace
    member, person, _ = join(owner, team, "priya")
    owner.patch(
        f"/api/tasks/{task['id']}", json={"version": 1, "assignee_id": person["id"]}
    )
    assert (
        owner.delete(f"/api/teams/{team['id']}/members/{person['id']}").status_code
        == 200
    )
    detail = owner.get(f"/api/tasks/{task['id']}").json()
    assert detail["assignee_id"] is None and detail["version"] == 3
    assert any(h["event"] == "unassigned" for h in detail["history"])
    assert member.get(f"/api/tasks/{task['id']}").status_code == 404
    assert (
        owner.patch(
            f"/api/tasks/{task['id']}", json={"version": 2, "title": "Stale"}
        ).status_code
        == 409
    )


def test_delete_preserves_immutable_history(workspace, database):
    owner, _, _, _, task = workspace
    assert owner.delete(f"/api/tasks/{task['id']}?version=1").status_code == 200
    assert owner.get(f"/api/tasks/{task['id']}").status_code == 404
    with database() as session:
        assert session.get(Task, task["id"]).deleted
        assert (
            len(
                session.scalars(
                    select(Activity).where(Activity.task_id == task["id"])
                ).all()
            )
            == 2
        )
        with pytest.raises(DatabaseError):
            session.execute(text("DELETE FROM activity_history"))
        session.rollback()


def test_archiving_makes_project_read_only(workspace):
    owner, _, _, project, task = workspace
    assert (
        owner.patch(
            f"/api/projects/{project['id']}", json={"archived": True}
        ).status_code
        == 200
    )
    assert (
        owner.patch(
            f"/api/tasks/{task['id']}", json={"version": 1, "title": "No"}
        ).status_code
        == 409
    )
    assert owner.get(f"/api/tasks/{task['id']}").status_code == 200
    assert (
        owner.patch(
            f"/api/projects/{project['id']}", json={"archived": False}
        ).status_code
        == 200
    )
    assert (
        owner.patch(
            f"/api/tasks/{task['id']}", json={"version": 1, "title": "Yes"}
        ).status_code
        == 200
    )


def test_session_logout_and_origin_check(database):
    client, user = account("tester")
    assert client.get("/api/me").json()["id"] == user["id"]
    assert (
        client.post(
            "/api/teams",
            headers={"Origin": "https://untrusted.example"},
            json={"name": "Bad"},
        ).status_code
        == 403
    )
    client.post("/api/auth/logout")
    assert client.get("/api/me").status_code == 401
    assert (
        client.post(
            "/api/auth/login",
            json={"email": user["email"], "password": "wrong-password"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/auth/login",
            json={"email": user["email"], "password": "test-password-123"},
        ).status_code
        == 200
    )


def test_password_spaces_are_preserved(database):
    client = TestClient(app)
    credentials = {"email": "spaces@example.com", "password": "  exact-password  "}
    assert (
        client.post(
            "/api/auth/signup", json={**credentials, "name": "Alex"}
        ).status_code
        == 201
    )
    client.post("/api/auth/logout")
    assert (
        client.post(
            "/api/auth/login", json={**credentials, "password": "exact-password"}
        ).status_code
        == 401
    )
    assert client.post("/api/auth/login", json=credentials).status_code == 200


def test_role_changes_take_effect_and_owner_is_protected(workspace):
    owner, owner_user, team, _, task = workspace
    member, person, _ = join(owner, team, "priya")
    assert (
        owner.patch(
            f"/api/teams/{team['id']}/members/{person['id']}", json={"role": "VIEWER"}
        ).status_code
        == 200
    )
    assert (
        member.patch(
            f"/api/tasks/{task['id']}", json={"version": 1, "title": "No"}
        ).status_code
        == 403
    )
    assert (
        owner.delete(f"/api/teams/{team['id']}/members/{owner_user['id']}").status_code
        == 409
    )
