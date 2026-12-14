from datetime import date
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class Credentials(Input):
    email: EmailStr
    password: Annotated[
        str, StringConstraints(strip_whitespace=False, min_length=10, max_length=128)
    ]


class Signup(Credentials):
    name: str = Field(min_length=1, max_length=80)


class TeamCreate(Input):
    name: str = Field(min_length=1, max_length=100)
    sample: bool = False


class InviteCreate(Input):
    email: EmailStr
    role: Literal["ADMIN", "MEMBER", "VIEWER"] = "MEMBER"


class AcceptInvite(Input):
    token: str = Field(min_length=20, max_length=200)


class RoleUpdate(Input):
    role: Literal["ADMIN", "MEMBER", "VIEWER"]


class ProjectCreate(Input):
    name: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=2000)


class ProjectUpdate(Input):
    archived: bool


class TaskFields(Input):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=10000)
    assignee_id: str | None = None
    priority: Literal["LOW", "MEDIUM", "HIGH"] = "MEDIUM"
    status: Literal["TO_DO", "IN_PROGRESS", "DONE"] = "TO_DO"
    due_date: date | None = None


class TaskEdit(Input):
    version: int = Field(ge=1)
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=10000)
    assignee_id: str | None = None
    priority: Literal["LOW", "MEDIUM", "HIGH"] | None = None
    status: Literal["TO_DO", "IN_PROGRESS", "DONE"] | None = None
    due_date: date | None = None


class CommentCreate(Input):
    body: str = Field(min_length=1, max_length=5000)
