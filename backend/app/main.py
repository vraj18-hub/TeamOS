import hashlib
import hmac
import os
import secrets
from typing import Annotated

from fastapi import FastAPI, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import select, update, delete
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .database import get_db
from .models import (
    User,
    LoginSession,
    Team,
    Membership,
    Invite,
    Project,
    Task,
    Comment,
    Activity,
    now,
)
from .schemas import (
    Signup,
    Credentials,
    TeamCreate,
    InviteCreate,
    AcceptInvite,
    RoleUpdate,
    ProjectCreate,
    ProjectUpdate,
    TaskFields,
    TaskEdit,
    CommentCreate,
)

app = FastAPI(title="TeamOS API", version="3.0.0")
Db = Annotated[Session, Depends(get_db)]
COOKIE = "teamos_session"
FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://127.0.0.1:3000")
ALLOWED_ORIGINS = {FRONTEND_ORIGIN, "http://localhost:3000"}
SECURE_COOKIE = os.getenv("SECURE_COOKIE", "false").lower() == "true"


@app.middleware("http")
async def check_origin(request: Request, call_next):
    # The browser sends Origin for cross-site writes, even when cookies exist.
    origin = request.headers.get("origin")
    if (
        request.method not in {"GET", "HEAD", "OPTIONS"}
        and origin
        and origin not in ALLOWED_ORIGINS
    ):
        return JSONResponse(
            {"detail": "This request came from an untrusted page."}, status_code=403
        )
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    hashed = hashlib.scrypt(
        password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1
    ).hex()
    return f"{salt}${hashed}"


def user_data(user):
    return {"id": user.id, "name": user.name, "email": user.email}


def current_user(request: Request, db: Db):
    token = request.cookies.get(COOKIE, "")
    session = db.get(LoginSession, digest(token))
    if not session or session.expires_at <= now():
        raise HTTPException(401, "Please sign in to continue.")
    return db.get(User, session.user_id)


CurrentUser = Annotated[User, Depends(current_user)]


def open_session(db, user, response):
    token = secrets.token_urlsafe(32)
    db.add(
        LoginSession(
            token_hash=digest(token), user_id=user.id, expires_at=now() + 604800
        )
    )
    db.commit()
    response.set_cookie(
        COOKIE,
        token,
        httponly=True,
        secure=SECURE_COOKIE,
        samesite="lax",
        max_age=604800,
        path="/",
    )


def membership(db, team_id, user_id, roles=None):
    member = db.get(Membership, (team_id, user_id))
    if not member:
        raise HTTPException(404, "Team not found.")
    if roles and member.role not in roles:
        raise HTTPException(403, "Your team role does not allow this action.")
    return member


EDIT_ROLES = {"OWNER", "ADMIN", "MEMBER"}
MANAGE_ROLES = {"OWNER", "ADMIN"}


def get_project(db, project_id, user_id, edit=False):
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(404, "Project not found.")
    membership(db, project.team_id, user_id, EDIT_ROLES if edit else None)
    if edit and project.archived:
        raise HTTPException(409, "Restore this project before editing its tasks.")
    return project


def get_task(db, task_id, user_id, edit=False):
    task = db.get(Task, task_id)
    if not task or task.deleted:
        raise HTTPException(404, "Task not found.")
    project = get_project(db, task.project_id, user_id, edit)
    return task, project


def task_data(task):
    return {
        key: getattr(task, key)
        for key in [
            "id",
            "project_id",
            "title",
            "description",
            "assignee_id",
            "priority",
            "status",
            "due_date",
            "version",
            "created_at",
        ]
    }


from .collaboration import (
    blockers,
    require_unblocked,
    task_notifications,
    mention_notifications,
)


def record(db, task, user, event, old=None):
    task_notifications(db, task, user, old)
    db.flush()
    db.add(
        Activity(
            task_id=task.id,
            actor_id=user.id,
            event=event,
            old_value=old,
            new_value={
                **task_data(task),
                "blockers": [t.id for t in blockers(db, task.id)],
            },
        )
    )


def validate_assignee(db, team_id, assignee_id):
    if assignee_id and not db.get(Membership, (team_id, assignee_id)):
        raise HTTPException(422, "Choose an assignee who belongs to this team.")


def lock_team(db, team_id):
    # Serializes membership changes with assignments on Postgres and SQLite.
    db.execute(update(Team).where(Team.id == team_id).values(name=Team.name))


@app.get("/api/health")
def health(db: Db):
    db.execute(select(1))
    return {"status": "ok"}


@app.post("/api/auth/signup", status_code=201)
def signup(data: Signup, response: Response, db: Db):
    user = User(
        email=str(data.email).lower(),
        name=data.name,
        password_hash=password_hash(data.password),
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            409, "An account with this email already exists. Please sign in."
        )
    open_session(db, user, response)
    return user_data(user)


@app.post("/api/auth/login")
def login(data: Credentials, response: Response, db: Db):
    user = db.scalar(select(User).where(User.email == str(data.email).lower()))
    stored = user.password_hash if user else password_hash("invalid-placeholder")
    valid = hmac.compare_digest(
        password_hash(data.password, stored.split("$")[0]), stored
    )
    if not user or not valid:
        raise HTTPException(401, "Email or password is incorrect.")
    open_session(db, user, response)
    return user_data(user)


@app.post("/api/auth/logout")
def logout(request: Request, response: Response, db: Db):
    db.execute(
        delete(LoginSession).where(
            LoginSession.token_hash == digest(request.cookies.get(COOKIE, ""))
        )
    )
    db.commit()
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@app.get("/api/me")
def me(user: CurrentUser):
    return user_data(user)


@app.get("/api/teams")
def teams(db: Db, user: CurrentUser):
    rows = db.execute(
        select(Team, Membership.role)
        .join(Membership)
        .where(Membership.user_id == user.id)
        .order_by(Team.created_at, Team.id)
    )
    return [{"id": team.id, "name": team.name, "role": role} for team, role in rows]


@app.post("/api/teams", status_code=201)
def create_team(data: TeamCreate, db: Db, user: CurrentUser):
    team = Team(name=data.name)
    db.add(team)
    db.flush()
    db.add(Membership(team_id=team.id, user_id=user.id, role="OWNER"))
    if data.sample:
        project = Project(
            team_id=team.id,
            name="College event",
            description="Bring the team together. Make something worth showing up for.",
        )
        db.add(project)
        db.flush()
        for title, description, status, priority in [
            (
                "Book the event room",
                "Check capacity and confirm the room with the college office.",
                "IN_PROGRESS",
                "HIGH",
            ),
            (
                "Design the event poster",
                "Include the event name, date, venue, and registration details.",
                "TO_DO",
                "MEDIUM",
            ),
            (
                "Invite our guest speakers",
                "Make a shortlist and send the invitation after confirming the venue.",
                "TO_DO",
                "HIGH",
            ),
            (
                "Plan the welcome desk",
                "List the materials and volunteers we need for check-in.",
                "TO_DO",
                "LOW",
            ),
            (
                "Choose an event theme",
                "Agree on a theme that brings our community together.",
                "DONE",
                "MEDIUM",
            ),
        ]:
            task = Task(
                project_id=project.id,
                title=title,
                description=description,
                status=status,
                priority=priority,
                assignee_id=user.id,
            )
            db.add(task)
            db.flush()
            record(db, task, user, "created")
    db.commit()
    return {"id": team.id, "name": team.name, "role": "OWNER"}


@app.get("/api/teams/{team_id}/members")
def members(team_id: str, db: Db, user: CurrentUser):
    membership(db, team_id, user.id)
    return [
        {**user_data(member), "role": role}
        for member, role in db.execute(
            select(User, Membership.role)
            .join(Membership)
            .where(Membership.team_id == team_id)
            .order_by(User.name)
        )
    ]


@app.post("/api/teams/{team_id}/invites", status_code=201)
def invite(team_id: str, data: InviteCreate, db: Db, user: CurrentUser):
    member = membership(db, team_id, user.id, MANAGE_ROLES)
    if member.role == "ADMIN" and data.role == "ADMIN":
        raise HTTPException(403, "Only the owner can invite another admin.")
    existing = db.scalar(
        select(User)
        .join(Membership)
        .where(Membership.team_id == team_id, User.email == str(data.email).lower())
    )
    if existing:
        raise HTTPException(409, "This person already belongs to your team.")
    token = secrets.token_urlsafe(32)
    invitation = Invite(
        team_id=team_id,
        email=str(data.email).lower(),
        role=data.role,
        token_hash=digest(token),
        expires_at=now() + 604800,
    )
    db.add(invitation)
    db.commit()
    return {
        "url": f"{FRONTEND_ORIGIN}/?invite={token}",
        "email": invitation.email,
        "expires_at": invitation.expires_at,
    }


@app.post("/api/invites/accept")
def accept(data: AcceptInvite, db: Db, user: CurrentUser):
    invitation = db.scalar(
        select(Invite).where(Invite.token_hash == digest(data.token))
    )
    if not invitation:
        raise HTTPException(404, "This invite link is invalid.")
    lock_team(db, invitation.team_id)
    db.refresh(invitation)
    if invitation.email != user.email:
        raise HTTPException(
            403, f"Sign in with {invitation.email} to accept this invitation."
        )
    if invitation.accepted_at:
        raise HTTPException(409, "This invitation has already been used.")
    if invitation.expires_at <= now():
        raise HTTPException(
            410, "This invitation expired. Ask the team owner for a new link."
        )
    if db.get(Membership, (invitation.team_id, user.id)):
        raise HTTPException(409, "You already belong to this team.")
    db.add(
        Membership(team_id=invitation.team_id, user_id=user.id, role=invitation.role)
    )
    invitation.accepted_at = now()
    db.commit()
    return {"team_id": invitation.team_id}


@app.patch("/api/teams/{team_id}/members/{member_id}")
def change_role(
    team_id: str, member_id: str, data: RoleUpdate, db: Db, user: CurrentUser
):
    lock_team(db, team_id)
    membership(db, team_id, user.id, {"OWNER"})
    target = membership(db, team_id, member_id)
    if target.role == "OWNER":
        raise HTTPException(409, "The team owner must keep the owner role.")
    target.role = data.role
    db.commit()
    return {"ok": True}


@app.delete("/api/teams/{team_id}/members/{member_id}")
def remove_member(team_id: str, member_id: str, db: Db, user: CurrentUser):
    lock_team(db, team_id)
    membership(db, team_id, user.id, {"OWNER"})
    target = membership(db, team_id, member_id)
    if target.role == "OWNER":
        raise HTTPException(409, "The owner cannot be removed.")
    tasks = db.scalars(
        select(Task)
        .join(Project)
        .where(
            Project.team_id == team_id,
            Task.assignee_id == member_id,
            Task.deleted == False,
        )
    ).all()
    for task in tasks:
        old = task_data(task)
        task.assignee_id = None
        task.version += 1
        record(db, task, user, "unassigned", old)
    db.delete(target)
    db.commit()
    return {"ok": True}


@app.get("/api/teams/{team_id}/projects")
def projects(team_id: str, db: Db, user: CurrentUser):
    membership(db, team_id, user.id)
    return [
        {
            "id": p.id,
            "name": p.name,
            "description": p.description,
            "archived": p.archived,
        }
        for p in db.scalars(
            select(Project).where(Project.team_id == team_id).order_by(Project.name)
        )
    ]


@app.post("/api/teams/{team_id}/projects", status_code=201)
def create_project(team_id: str, data: ProjectCreate, db: Db, user: CurrentUser):
    membership(db, team_id, user.id, MANAGE_ROLES)
    project = Project(team_id=team_id, **data.model_dump())
    db.add(project)
    db.commit()
    return {
        "id": project.id,
        "name": project.name,
        "description": project.description,
        "archived": False,
    }


@app.patch("/api/projects/{project_id}")
def update_project(project_id: str, data: ProjectUpdate, db: Db, user: CurrentUser):
    project = get_project(db, project_id, user.id)
    lock_team(db, project.team_id)
    membership(db, project.team_id, user.id, MANAGE_ROLES)
    project.archived = data.archived
    db.commit()
    return {"ok": True}


@app.get("/api/projects/{project_id}/tasks")
def tasks(project_id: str, db: Db, user: CurrentUser):
    get_project(db, project_id, user.id)
    return [
        task_data(task)
        for task in db.scalars(
            select(Task)
            .where(Task.project_id == project_id, Task.deleted == False)
            .order_by(Task.created_at, Task.id)
        )
    ]


@app.post("/api/projects/{project_id}/tasks", status_code=201)
def create_task(project_id: str, data: TaskFields, db: Db, user: CurrentUser):
    project = get_project(db, project_id, user.id)
    lock_team(db, project.team_id)
    db.expire_all()
    get_project(db, project_id, user.id, edit=True)
    validate_assignee(db, project.team_id, data.assignee_id)
    task = Task(project_id=project_id, **data.model_dump(mode="json"))
    db.add(task)
    db.flush()
    record(db, task, user, "created")
    db.commit()
    return task_data(task)


@app.get("/api/tasks/{task_id}")
def task_detail(task_id: str, db: Db, user: CurrentUser):
    task, _ = get_task(db, task_id, user.id)
    comments = [
        {"id": c.id, "body": c.body, "author": author.name, "created_at": c.created_at}
        for c, author in db.execute(
            select(Comment, User)
            .join(User, User.id == Comment.author_id)
            .where(Comment.task_id == task_id)
            .order_by(Comment.created_at, Comment.id)
        )
    ]
    history = [
        {
            "id": a.id,
            "event": a.event,
            "actor": actor.name,
            "old_value": a.old_value,
            "new_value": a.new_value,
            "created_at": a.created_at,
        }
        for a, actor in db.execute(
            select(Activity, User)
            .join(User, User.id == Activity.actor_id)
            .where(Activity.task_id == task_id)
            .order_by(Activity.new_value["version"].as_integer(), Activity.id)
        )
    ]
    return {**task_data(task), "comments": comments, "history": history}


def mutate_task(db, task_id, user, version, changes, event):
    task, project = get_task(db, task_id, user.id)
    lock_team(db, project.team_id)
    db.expire_all()
    task, project = get_task(db, task_id, user.id, edit=True)
    if "assignee_id" in changes:
        validate_assignee(db, project.team_id, changes["assignee_id"])
    if changes.get("status") == "DONE":
        require_unblocked(db, task_id)
    if changes.get("deleted"):
        from .models import Dependency

        if db.scalar(
            select(Dependency.task_id)
            .join(Task, Task.id == Dependency.task_id)
            .where(Dependency.blocked_by_id == task_id, Task.deleted == False)
        ):
            raise HTTPException(
                409, "Remove this task from dependent tasks before deleting it."
            )
    old = task_data(task)
    result = db.execute(
        update(Task)
        .where(Task.id == task_id, Task.version == version, Task.deleted == False)
        .values(**changes, version=version + 1)
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        raise HTTPException(
            409,
            {
                "message": "Someone changed this task while you were editing. Your draft is still here.",
                "latest": old,
            },
        )
    db.refresh(task)
    record(db, task, user, event, old)
    db.commit()
    return task_data(task)


@app.patch("/api/tasks/{task_id}")
def edit_task(task_id: str, data: TaskEdit, db: Db, user: CurrentUser):
    changes = data.model_dump(exclude_unset=True, exclude={"version"}, mode="json")
    for field in {"title", "description", "priority", "status"}:
        if field in changes and changes[field] is None:
            raise HTTPException(422, f"{field} cannot be empty.")
    return mutate_task(db, task_id, user, data.version, changes, "updated")


@app.delete("/api/tasks/{task_id}")
def delete_task(task_id: str, version: int, db: Db, user: CurrentUser):
    mutate_task(db, task_id, user, version, {"deleted": True}, "deleted")
    return {"ok": True}


@app.post("/api/tasks/{task_id}/comments", status_code=201)
def comment(task_id: str, data: CommentCreate, db: Db, user: CurrentUser):
    _, project = get_task(db, task_id, user.id)
    lock_team(db, project.team_id)
    db.expire_all()
    get_task(db, task_id, user.id, edit=True)
    comment = Comment(task_id=task_id, author_id=user.id, body=data.body)
    db.add(comment)
    mention_notifications(db, db.get(Task, task_id), user, data.body)
    db.commit()
    return {
        "id": comment.id,
        "body": comment.body,
        "author": user.name,
        "created_at": comment.created_at,
    }


from .v2 import router as v2_router

app.include_router(v2_router)

from .meetings import router as meetings_router

app.include_router(meetings_router)
