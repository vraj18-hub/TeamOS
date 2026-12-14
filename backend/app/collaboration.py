"""Dependency rules and notifications shared by task routes."""

import re
from fastapi import HTTPException
from sqlalchemy import select
from .models import Task, Project, Dependency, Notification, Follow, Membership, User


def blockers(db, task_id):
    return db.scalars(
        select(Task)
        .join(Dependency, Dependency.blocked_by_id == Task.id)
        .where(Dependency.task_id == task_id, Task.deleted == False)
    ).all()


def require_unblocked(db, task_id):
    pending = [t.title for t in blockers(db, task_id) if t.status != "DONE"]
    if pending:
        raise HTTPException(409, "Finish these blockers first: " + ", ".join(pending))


def notify(db, task, actor, recipients, message):
    project = db.get(Project, task.project_id)
    for user_id in set(recipients) - {None, actor.id}:
        if db.get(Membership, (project.team_id, user_id)):
            db.add(
                Notification(
                    team_id=project.team_id,
                    user_id=user_id,
                    task_id=task.id,
                    message=message,
                )
            )


def task_notifications(db, task, actor, old):
    if task.assignee_id and (not old or task.assignee_id != old["assignee_id"]):
        notify(
            db,
            task,
            actor,
            [task.assignee_id],
            f"{actor.name} assigned you “{task.title}”.",
        )
    if old and task.status != old["status"]:
        followers = db.scalars(
            select(Follow.user_id).where(Follow.task_id == task.id)
        ).all()
        notify(
            db,
            task,
            actor,
            [*followers, task.assignee_id],
            f"{actor.name} moved “{task.title}” to {task.status.lower().replace('_', ' ')}.",
        )


def mention_notifications(db, task, actor, body):
    emails = {
        value.lower()
        for value in re.findall(r"@([\w.+-]+@[\w.-]+\.[A-Za-z]{2,})", body)
    }
    recipients = db.scalars(select(User.id).where(User.email.in_(emails))).all()
    notify(
        db, task, actor, recipients, f"{actor.name} mentioned you on “{task.title}”."
    )
