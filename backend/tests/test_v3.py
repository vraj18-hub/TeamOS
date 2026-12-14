import json
from test_flows import database, workspace, join
from app import meetings


def test_meeting_review_flow(workspace, monkeypatch):
    owner, _, team, project, _ = workspace
    member, person, _ = join(owner, team, "priya")
    base = f"/api/teams/{team['id']}/meetings"
    created = owner.post(
        base,
        json={
            "title": "Launch planning",
            "transcript": "Priya will prepare the launch page by 2026-12-24.",
        },
    )
    assert created.status_code == 201, created.text
    mid = created.json()["id"]
    assert member.get(base).json()[0]["transcript"].startswith("Priya")

    def fake_post(*args, **kwargs):
        class Response:
            def raise_for_status(self):
                pass

            def json(self):
                return {
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "summary": "Priya will prepare the launch page.",
                                        "suggestions": [
                                            {
                                                "title": "Prepare launch page",
                                                "description": "Build the page",
                                                "assignee_id": person["id"],
                                                "due_date": "2026-12-24",
                                            }
                                        ],
                                    }
                                )
                            }
                        }
                    ]
                }

        return Response()

    monkeypatch.setattr(meetings.httpx, "post", fake_post)
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    analyzed = owner.post(f"{base}/{mid}/analyze")
    assert analyzed.status_code == 200, analyzed.text
    suggestion = analyzed.json()["suggestions"][0]
    assert suggestion["state"] == "PENDING"
    assert (
        owner.get(f"/api/projects/{project['id']}/tasks").json()[0]["title"]
        == "Book the room"
    )
    accepted = owner.post(
        f"{base}/{mid}/suggestions/{suggestion['id']}/accept",
        json={
            "project_id": project["id"],
            "title": "Prepare launch page",
            "description": "Build the page",
            "assignee_id": person["id"],
            "due_date": "2026-12-24",
        },
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["title"] == "Prepare launch page"
    assert (
        owner.post(
            f"{base}/{mid}/suggestions/{suggestion['id']}/accept",
            json={"project_id": project["id"], "title": "Duplicate"},
        ).status_code
        == 409
    )
    assert len(member.get(f"/api/teams/{team['id']}/notifications").json()) == 1


def test_meeting_team_isolation_and_viewer_permissions(workspace):
    owner, _, team, project, _ = workspace
    viewer, _, _ = join(owner, team, "viewer", "VIEWER")
    stranger, _, _ = join(owner, team, "member")
    base = f"/api/teams/{team['id']}/meetings"
    assert viewer.post(base, json={"title": "Not allowed"}).status_code == 403
    assert (
        owner.post(
            base, json={"title": "Wrong calendar", "event_id": "not-found"}
        ).status_code
        == 422
    )
    mid = owner.post(base, json={"title": "Planning"}).json()["id"]
    assert viewer.get(base).status_code == 200
    assert (
        viewer.put(f"{base}/{mid}/transcript", json={"transcript": "No"}).status_code
        == 403
    )
    assert owner.post(f"{base}/{mid}/analyze").status_code == 422
    assert (
        owner.put(
            f"{base}/{mid}/transcript", json={"transcript": "Decisions recorded"}
        ).status_code
        == 200
    )
    assert stranger.get(base).status_code == 200


import httpx


def test_analysis_reports_key_and_connection_errors(workspace, monkeypatch):
    owner, _, team, _, _ = workspace
    base = f"/api/teams/{team['id']}/meetings"
    mid = owner.post(
        base,
        json={"title": "Planning", "transcript": "Alex will draft the launch page."},
    ).json()["id"]
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")

    def rejected(*args, **kwargs):
        request = httpx.Request("POST", "https://api.openai.com/v1/chat/completions")
        response = httpx.Response(401, request=request)
        raise httpx.HTTPStatusError("rejected", request=request, response=response)

    monkeypatch.setattr(meetings.httpx, "post", rejected)
    result = owner.post(f"{base}/{mid}/analyze")
    assert result.status_code == 502
    assert "rejected the API key" in result.json()["detail"]

    def unreachable(*args, **kwargs):
        raise httpx.ConnectError("network unavailable")

    monkeypatch.setattr(meetings.httpx, "post", unreachable)
    result = owner.post(f"{base}/{mid}/analyze")
    assert result.status_code == 502
    assert "could not reach OpenAI" in result.json()["detail"]
    assert owner.get(base).json()[0]["transcript"].startswith("Alex")


def test_gemini_analysis_uses_gemini_key_and_review_flow(workspace, monkeypatch):
    owner, _, team, project, _ = workspace
    base = f"/api/teams/{team['id']}/meetings"
    mid = owner.post(
        base,
        json={
            "title": "Gemini planning",
            "transcript": "Alex will build the landing page.",
        },
    ).json()["id"]
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    monkeypatch.setenv("OPENAI_API_KEY", "wrong-openai-key")
    captured = {}

    def fake_post(url, **kwargs):
        captured.update(url=url, **kwargs)

        class Response:
            def raise_for_status(self):
                pass

            def json(self):
                return {
                    "steps": [
                        {
                            "type": "model_output",
                            "content": [
                                {
                                    "type": "text",
                                    "text": json.dumps(
                                        {
                                            "summary": "Alex owns the landing page.",
                                            "suggestions": [
                                                {
                                                    "title": "Build landing page",
                                                    "description": "Create the page",
                                                    "assignee_id": None,
                                                    "due_date": None,
                                                }
                                            ],
                                        }
                                    ),
                                }
                            ],
                        }
                    ]
                }

        return Response()

    monkeypatch.setattr(meetings.httpx, "post", fake_post)
    result = owner.post(f"{base}/{mid}/analyze")
    assert result.status_code == 200, result.text
    assert captured["url"] == meetings.GEMINI_URL
    assert captured["headers"]["x-goog-api-key"] == "test-gemini-key"
    assert "Authorization" not in captured["headers"]
    assert result.json()["suggestions"][0]["title"] == "Build landing page"
    assert len(owner.get(f"/api/projects/{project['id']}/tasks").json()) == 1


def test_gemini_audio_transcription(workspace, monkeypatch):
    owner, _, team, _, _ = workspace
    base = f"/api/teams/{team['id']}/meetings"
    mid = owner.post(base, json={"title": "Recorded meeting"}).json()["id"]
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    captured = {}

    class Client:
        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def post(self, url, **kwargs):
            captured.update(url=url, **kwargs)

            class Response:
                def raise_for_status(self):
                    pass

                def json(self):
                    return {
                        "steps": [
                            {
                                "type": "model_output",
                                "content": [
                                    {
                                        "type": "text",
                                        "text": "Alex will build the page.",
                                    }
                                ],
                            }
                        ]
                    }

            return Response()

    monkeypatch.setattr(meetings.httpx, "AsyncClient", Client)
    response = owner.post(
        f"{base}/{mid}/audio",
        content=b"fake-webm-audio",
        headers={"Content-Type": "audio/webm"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["transcript"] == "Alex will build the page."
    assert captured["url"] == meetings.GEMINI_URL
    assert captured["json"]["input"][1]["mime_type"] == "audio/webm"
    assert captured["json"]["input"][1]["data"]
