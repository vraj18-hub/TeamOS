import asyncio
import hashlib
import json
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import Field, model_validator
from sqlalchemy import select, delete

from .database import SessionLocal
from .main import (
    Db,
    CurrentUser,
    membership,
    get_task,
    get_project,
    lock_team,
    record,
    task_data,
    EDIT_ROLES,
    COOKIE,
    digest,
)
from .models import (
    Task,
    Project,
    Dependency,
    CalendarEvent,
    Notification,
    MeetingNote,
    MeetingSuggestion,
    Follow,
    Comment,
    Membership,
    LoginSession,
    now,
)
from .schemas import Input
from .collaboration import blockers

router = APIRouter()


class DependencyInput(Input):
    blocked_by_id: str
    version: int = Field(ge=1)


class EventInput(Input):
    title: str = Field(min_length=1, max_length=200)
    kind: Literal["MEETING", "LEAVE"]
    starts_at: datetime
    ends_at: datetime

    @model_validator(mode="after")
    def validate_dates(self):
        if self.starts_at.tzinfo is None or self.ends_at.tzinfo is None:
            raise ValueError("Choose dates with a timezone.")
        if self.ends_at <= self.starts_at:
            raise ValueError("The end must be after the start.")
        return self


@router.get("/api/tasks/{task_id}/dependencies")
def dependencies(task_id: str, db: Db, user: CurrentUser):
    get_task(db, task_id, user.id)
    return [task_data(task) for task in blockers(db, task_id)]


@router.post("/api/tasks/{task_id}/dependencies")
def add_dependency(task_id: str, data: DependencyInput, db: Db, user: CurrentUser):
    task, project = get_task(db, task_id, user.id)
    lock_team(db, project.team_id)
    db.expire_all()
    task, _ = get_task(db, task_id, user.id, edit=True)
    blocker, _ = get_task(db, data.blocked_by_id, user.id)
    if task.version != data.version:
        raise HTTPException(
            409, "This task changed. Reopen it before changing dependencies."
        )
    if task.project_id != blocker.project_id:
        raise HTTPException(422, "Choose a task from the same project.")
    if task.status == "DONE" and blocker.status != "DONE":
        raise HTTPException(
            409, "Reopen this completed task before adding an unfinished blocker."
        )
    pending, visited = [blocker.id], set()
    while pending:
        current = pending.pop()
        if current == task_id:
            raise HTTPException(409, "This dependency would create a loop.")
        if current not in visited:
            visited.add(current)
            pending.extend(
                db.scalars(
                    select(Dependency.blocked_by_id).where(
                        Dependency.task_id == current
                    )
                ).all()
            )
    if db.get(Dependency, (task_id, blocker.id)):
        raise HTTPException(409, "That blocker is already linked.")
    old = {**task_data(task), "blockers": [t.id for t in blockers(db, task_id)]}
    db.add(Dependency(task_id=task_id, blocked_by_id=blocker.id))
    task.version += 1
    record(db, task, user, "dependency_added", old)
    db.commit()
    return task_data(task)


@router.delete("/api/tasks/{task_id}/dependencies/{blocker_id}")
def remove_dependency(
    task_id: str, blocker_id: str, version: int, db: Db, user: CurrentUser
):
    task, project = get_task(db, task_id, user.id)
    lock_team(db, project.team_id)
    db.expire_all()
    task, _ = get_task(db, task_id, user.id, edit=True)
    if task.version != version:
        raise HTTPException(
            409, "This task changed. Reopen it before removing a blocker."
        )
    link = db.get(Dependency, (task_id, blocker_id))
    if not link:
        raise HTTPException(404, "Blocker not found.")
    old = {**task_data(task), "blockers": [t.id for t in blockers(db, task_id)]}
    db.delete(link)
    task.version += 1
    record(db, task, user, "dependency_removed", old)
    db.commit()
    return task_data(task)


@router.put("/api/tasks/{task_id}/follow")
def follow(task_id: str, db: Db, user: CurrentUser):
    _, project = get_task(db, task_id, user.id)
    lock_team(db, project.team_id)
    db.expire_all()
    get_task(db, task_id, user.id)
    if not db.get(Follow, (task_id, user.id)):
        db.add(Follow(task_id=task_id, user_id=user.id))
    db.commit()
    return {"following": True}


@router.get("/api/tasks/{task_id}/follow")
def following(task_id: str, db: Db, user: CurrentUser):
    get_task(db, task_id, user.id)
    return {"following": db.get(Follow, (task_id, user.id)) is not None}


@router.delete("/api/tasks/{task_id}/follow")
def unfollow(task_id: str, db: Db, user: CurrentUser):
    get_task(db, task_id, user.id)
    db.execute(
        delete(Follow).where(Follow.task_id == task_id, Follow.user_id == user.id)
    )
    db.commit()
    return {"following": False}


@router.get("/api/teams/{team_id}/calendar")
def calendar(team_id: str, db: Db, user: CurrentUser):
    membership(db, team_id, user.id)
    events = [
        dict(
            id=e.id,
            title=e.title,
            kind=e.kind,
            user_id=e.user_id,
            starts_at=e.starts_at,
            ends_at=e.ends_at,
        )
        for e in db.scalars(
            select(CalendarEvent).where(CalendarEvent.team_id == team_id)
        )
    ]
    for task in db.scalars(
        select(Task)
        .join(Project)
        .where(
            Project.team_id == team_id,
            Project.archived == False,
            Task.deleted == False,
            Task.due_date.is_not(None),
        )
    ):
        events.append(
            dict(
                id=task.id,
                task_id=task.id,
                project_id=task.project_id,
                title=task.title,
                kind="DEADLINE",
                user_id=task.assignee_id,
                starts_at=task.due_date,
                ends_at=task.due_date,
            )
        )
    return sorted(events, key=lambda e: e["starts_at"])


@router.post("/api/teams/{team_id}/calendar", status_code=201)
def create_event(team_id: str, data: EventInput, db: Db, user: CurrentUser):
    membership(db, team_id, user.id, EDIT_ROLES)
    lock_team(db, team_id)
    db.expire_all()
    membership(db, team_id, user.id, EDIT_ROLES)
    event = CalendarEvent(
        team_id=team_id,
        user_id=user.id,
        title=data.title,
        kind=data.kind,
        starts_at=data.starts_at.astimezone(timezone.utc).isoformat(),
        ends_at=data.ends_at.astimezone(timezone.utc).isoformat(),
    )
    db.add(event)
    db.commit()
    return {"id": event.id}


@router.delete("/api/teams/{team_id}/calendar/{event_id}")
def delete_event(team_id: str, event_id: str, db: Db, user: CurrentUser):
    membership(db, team_id, user.id, EDIT_ROLES)
    lock_team(db, team_id)
    db.expire_all()
    member = membership(db, team_id, user.id, EDIT_ROLES)
    event = db.get(CalendarEvent, event_id)
    if not event or event.team_id != team_id:
        raise HTTPException(404, "Event not found.")
    if event.user_id != user.id and (
        event.kind == "LEAVE" or member.role not in {"OWNER", "ADMIN"}
    ):
        raise HTTPException(403, "Only the creator can remove this event.")
    for meeting in db.scalars(
        select(MeetingNote).where(MeetingNote.event_id == event_id)
    ):
        meeting.event_id = None
    db.delete(event)
    db.commit()
    return {"ok": True}


@router.get("/api/teams/{team_id}/notifications")
def notifications(team_id: str, db: Db, user: CurrentUser):
    membership(db, team_id, user.id)
    return [
        dict(
            id=n.id,
            message=n.message,
            task_id=n.task_id,
            read=n.read,
            created_at=n.created_at,
        )
        for n in db.scalars(
            select(Notification)
            .where(Notification.team_id == team_id, Notification.user_id == user.id)
            .order_by(Notification.created_at.desc(), Notification.id)
            .limit(100)
        )
    ]


@router.patch("/api/notifications/{notification_id}/read")
def read_notification(notification_id: str, db: Db, user: CurrentUser):
    notification = db.get(Notification, notification_id)
    if not notification or notification.user_id != user.id:
        raise HTTPException(404, "Notification not found.")
    membership(db, notification.team_id, user.id)
    notification.read = True
    db.commit()
    return {"ok": True}


def team_revision(db, team_id, user_id):
    queries = [
        select(Task.id, Task.version, Task.deleted)
        .join(Project)
        .where(Project.team_id == team_id),
        select(Comment.id).join(Task).join(Project).where(Project.team_id == team_id),
        select(Project.id, Project.name, Project.archived).where(
            Project.team_id == team_id
        ),
        select(Membership.user_id, Membership.role).where(
            Membership.team_id == team_id
        ),
        select(CalendarEvent.id).where(CalendarEvent.team_id == team_id),
        select(Notification.id, Notification.read).where(
            Notification.team_id == team_id, Notification.user_id == user_id
        ),
        select(
            MeetingNote.id,
            MeetingNote.title,
            MeetingNote.transcript,
            MeetingNote.summary,
        ).where(MeetingNote.team_id == team_id),
        select(MeetingSuggestion.id, MeetingSuggestion.state, MeetingSuggestion.task_id)
        .join(MeetingNote)
        .where(MeetingNote.team_id == team_id),
    ]
    values = [
        sorted([tuple(row) for row in db.execute(query)], key=str) for query in queries
    ]
    return hashlib.sha256(json.dumps(values).encode()).hexdigest()


@router.get("/api/teams/{team_id}/events")
def events(team_id: str, request: Request, db: Db, user: CurrentUser):
    membership(db, team_id, user.id)
    user_id, token_hash = user.id, digest(request.cookies.get(COOKIE, ""))
    # A long-lived stream must not reserve a database pool connection.
    db.close()

    async def stream():
        previous = None
        while not await request.is_disconnected():
            with SessionLocal() as session:
                login = session.get(LoginSession, token_hash)
                if (
                    not login
                    or login.expires_at <= now()
                    or not session.get(Membership, (team_id, user_id))
                ):
                    yield "event: revoked\ndata: {}\n\n"
                    return
                revision = team_revision(session, team_id, user_id)
            if revision != previous:
                yield f"data: {json.dumps({'revision': revision})}\n\n"
                previous = revision
            else:
                yield ": heartbeat\n\n"
            await asyncio.sleep(1)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
