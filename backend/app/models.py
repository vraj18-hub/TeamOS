import time
import uuid

from sqlalchemy import (
    Column,
    String,
    Integer,
    Text,
    ForeignKey,
    CheckConstraint,
    Boolean,
    JSON,
)
from .database import Base


def uid():
    return str(uuid.uuid4())


def now():
    return int(time.time())


class User(Base):
    __tablename__ = "users"
    id = Column(String(36), primary_key=True, default=uid)
    email = Column(String(254), unique=True, nullable=False)
    name = Column(String(80), nullable=False)
    password_hash = Column(Text, nullable=False)


class LoginSession(Base):
    __tablename__ = "sessions"
    token_hash = Column(String(64), primary_key=True)
    user_id = Column(ForeignKey("users.id"), nullable=False)
    expires_at = Column(Integer, nullable=False)


class Team(Base):
    __tablename__ = "teams"
    id = Column(String(36), primary_key=True, default=uid)
    name = Column(String(100), nullable=False)
    created_at = Column(Integer, default=now, nullable=False)


class Membership(Base):
    __tablename__ = "team_members"
    team_id = Column(ForeignKey("teams.id"), primary_key=True)
    user_id = Column(ForeignKey("users.id"), primary_key=True)
    role = Column(String(10), nullable=False)
    __table_args__ = (CheckConstraint("role IN ('OWNER','ADMIN','MEMBER','VIEWER')"),)


class Invite(Base):
    __tablename__ = "invites"
    id = Column(String(36), primary_key=True, default=uid)
    team_id = Column(ForeignKey("teams.id"), nullable=False)
    email = Column(String(254), nullable=False)
    token_hash = Column(String(64), unique=True, nullable=False)
    role = Column(String(10), nullable=False)
    expires_at = Column(Integer, nullable=False)
    accepted_at = Column(Integer)
    __table_args__ = (CheckConstraint("role IN ('ADMIN','MEMBER','VIEWER')"),)


class Project(Base):
    __tablename__ = "projects"
    id = Column(String(36), primary_key=True, default=uid)
    team_id = Column(ForeignKey("teams.id"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    description = Column(Text, nullable=False, default="")
    archived = Column(Boolean, nullable=False, default=False)


class Task(Base):
    __tablename__ = "tasks"
    id = Column(String(36), primary_key=True, default=uid)
    project_id = Column(ForeignKey("projects.id"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=False, default="")
    assignee_id = Column(ForeignKey("users.id"))
    priority = Column(String(10), nullable=False, default="MEDIUM")
    status = Column(String(15), nullable=False, default="TO_DO")
    due_date = Column(String(10))
    version = Column(Integer, nullable=False, default=1)
    deleted = Column(Boolean, nullable=False, default=False)
    created_at = Column(Integer, nullable=False, default=now)
    __table_args__ = (
        CheckConstraint("priority IN ('LOW','MEDIUM','HIGH')"),
        CheckConstraint("status IN ('TO_DO','IN_PROGRESS','DONE')"),
        CheckConstraint("version >= 1"),
    )


class Comment(Base):
    __tablename__ = "comments"
    id = Column(String(36), primary_key=True, default=uid)
    task_id = Column(ForeignKey("tasks.id"), nullable=False, index=True)
    author_id = Column(ForeignKey("users.id"), nullable=False)
    body = Column(Text, nullable=False)
    created_at = Column(Integer, nullable=False, default=now)


class Activity(Base):
    __tablename__ = "activity_history"
    id = Column(String(36), primary_key=True, default=uid)
    task_id = Column(ForeignKey("tasks.id"), nullable=False, index=True)
    actor_id = Column(ForeignKey("users.id"), nullable=False)
    event = Column(String(30), nullable=False)
    old_value = Column(JSON)
    new_value = Column(JSON)
    created_at = Column(Integer, nullable=False, default=now)


class Dependency(Base):
    __tablename__ = "task_dependencies"
    task_id = Column(ForeignKey("tasks.id"), primary_key=True)
    blocked_by_id = Column(ForeignKey("tasks.id"), primary_key=True)
    __table_args__ = (CheckConstraint("task_id != blocked_by_id"),)


class CalendarEvent(Base):
    __tablename__ = "calendar_events"
    id = Column(String(36), primary_key=True, default=uid)
    team_id = Column(ForeignKey("teams.id"), nullable=False, index=True)
    user_id = Column(ForeignKey("users.id"), nullable=False)
    title = Column(String(200), nullable=False)
    kind = Column(String(10), nullable=False)
    starts_at = Column(String(40), nullable=False)
    ends_at = Column(String(40), nullable=False)
    __table_args__ = (CheckConstraint("kind IN ('MEETING','LEAVE')"),)


class Notification(Base):
    __tablename__ = "notifications"
    id = Column(String(36), primary_key=True, default=uid)
    team_id = Column(ForeignKey("teams.id"), nullable=False, index=True)
    user_id = Column(ForeignKey("users.id"), nullable=False, index=True)
    task_id = Column(ForeignKey("tasks.id"), nullable=False)
    message = Column(Text, nullable=False)
    read = Column(Boolean, nullable=False, default=False)
    created_at = Column(Integer, nullable=False, default=now)


class Follow(Base):
    __tablename__ = "task_followers"
    task_id = Column(ForeignKey("tasks.id"), primary_key=True)
    user_id = Column(ForeignKey("users.id"), primary_key=True)


class MeetingNote(Base):
    __tablename__ = "meeting_notes"
    id = Column(String(36), primary_key=True, default=uid)
    team_id = Column(ForeignKey("teams.id"), nullable=False, index=True)
    event_id = Column(ForeignKey("calendar_events.id"), nullable=True)
    created_by = Column(ForeignKey("users.id"), nullable=False)
    title = Column(String(200), nullable=False)
    transcript = Column(Text, nullable=False, default="")
    summary = Column(Text, nullable=False, default="")
    created_at = Column(Integer, nullable=False, default=now)


class MeetingSuggestion(Base):
    __tablename__ = "meeting_suggestions"
    id = Column(String(36), primary_key=True, default=uid)
    meeting_id = Column(ForeignKey("meeting_notes.id"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=False, default="")
    assignee_id = Column(ForeignKey("users.id"), nullable=True)
    due_date = Column(String(10), nullable=True)
    state = Column(String(10), nullable=False, default="PENDING")
    task_id = Column(ForeignKey("tasks.id"), nullable=True)
    __table_args__ = (CheckConstraint("state IN ('PENDING','ACCEPTED','DISMISSED')"),)
