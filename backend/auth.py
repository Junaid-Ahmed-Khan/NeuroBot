"""JWT authentication routes and dependencies for the monolithic API."""
from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any

import bcrypt
import jwt
from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator
from database import get_db, utcnow

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth", tags=["auth"])
bearer = HTTPBearer(auto_error=False)

SECRET_KEY = ""
JWT_ALGORITHM = "HS256"
ACCESS_MINUTES = 15
REFRESH_DAYS = 7
RESET_MINUTES = 30
EXPOSE_RESET_TOKEN = False
FRONTEND_URL = "http://localhost:5500"


def configure_auth(secret: str, frontend_url: str, access_minutes: int = 15,
                   refresh_days: int = 7, reset_minutes: int = 30,
                   expose_reset_token: bool = False) -> None:
    global SECRET_KEY, FRONTEND_URL, ACCESS_MINUTES, REFRESH_DAYS, RESET_MINUTES, EXPOSE_RESET_TOKEN
    SECRET_KEY = secret
    FRONTEND_URL = frontend_url.rstrip("/")
    ACCESS_MINUTES = access_minutes
    REFRESH_DAYS = refresh_days
    RESET_MINUTES = reset_minutes
    EXPOSE_RESET_TOKEN = expose_reset_token


Db = Annotated[Any, Depends(get_db)]


class SignupRequest(BaseModel):
    username: str = Field(min_length=3, max_length=30)
    email: EmailStr
    password: str
    confirm_password: str

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str) -> str:
        value = value.strip()
        if not value.isascii() or not value.replace("_", "a").isalnum():
            raise ValueError("Username must use letters, numbers, and underscores")
        if not 3 <= len(value) <= 30:
            raise ValueError("Username must be 3-30 characters")
        return value

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        if len(value) < 8 or len(value.encode("utf-8")) > 72:
            raise ValueError("Password must be 8-72 bytes long")
        if not any(c.isalpha() for c in value) or not any(c.isdigit() for c in value):
            raise ValueError("Password must contain at least one letter and one number")
        return value

    @model_validator(mode="after")
    def passwords_match(self):
        if self.password != self.confirm_password:
            raise ValueError("Passwords do not match")
        return self


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=10)


class ResetRequest(BaseModel):
    token: str = Field(min_length=10)
    new_password: str
    confirm_password: str

    @field_validator("new_password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        if len(value) < 8 or len(value.encode("utf-8")) > 72:
            raise ValueError("Password must be 8-72 bytes long")
        if not any(c.isalpha() for c in value) or not any(c.isdigit() for c in value):
            raise ValueError("Password must contain at least one letter and one number")
        return value

    @model_validator(mode="after")
    def passwords_match(self):
        if self.new_password != self.confirm_password:
            raise ValueError("Passwords do not match")
        return self


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=64)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        if encoded.startswith("$2"):
            return bcrypt.checkpw(password.encode(), encoded.encode())
        algorithm, salt_hex, digest_hex = encoded.split("$", 2)
        if algorithm != "scrypt":
            return False
        candidate = hashlib.scrypt(
            password.encode(), salt=bytes.fromhex(salt_hex), n=2**14, r=8, p=1, dklen=64
        )
        return hmac.compare_digest(candidate.hex(), digest_hex)
    except (ValueError, TypeError):
        return False


def _encode_token(claims: dict[str, Any]) -> str:
    return jwt.encode(claims, SECRET_KEY, algorithm=JWT_ALGORITHM)


def _issue_pair(db, user_id: int, family_id: str | None = None) -> dict:
    family_id = family_id or uuid.uuid4().hex
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=REFRESH_DAYS)
    refresh_id = uuid.uuid4().hex
    access = _encode_token({
        "sub": str(user_id), "type": "access", "iat": now,
        "exp": now + timedelta(minutes=ACCESS_MINUTES),
    })
    refresh = _encode_token({
        "sub": str(user_id), "type": "refresh", "jti": refresh_id,
        "fid": family_id, "iat": now, "exp": expires,
    })
    db.execute(
        "INSERT INTO refresh_tokens(jti,user_id,family_id,expires_at,revoked,created_at) VALUES(?,?,?,?,FALSE,?)",
        (refresh_id, user_id, family_id, expires, utcnow()),
    )
    return {"access_token": access, "refresh_token": refresh, "token_type": "bearer",
            "expires_in": ACCESS_MINUTES * 60}


def decode_token(token: str, expected_type: str) -> dict:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(401, "Token has expired", headers={"WWW-Authenticate": "Bearer"}) from None
    except jwt.PyJWTError:
        raise HTTPException(401, "Invalid token", headers={"WWW-Authenticate": "Bearer"}) from None
    if payload.get("type") != expected_type:
        raise HTTPException(401, "Invalid token type", headers={"WWW-Authenticate": "Bearer"})
    return payload


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)], db: Db
) -> dict:
    if credentials is None:
        raise HTTPException(401, "Not authenticated", headers={"WWW-Authenticate": "Bearer"})
    claims = decode_token(credentials.credentials, "access")
    row = db.execute("SELECT * FROM users WHERE id=?", (claims.get("sub"),)).fetchone()
    if row is None:
        raise HTTPException(401, "Not authenticated", headers={"WWW-Authenticate": "Bearer"})
    return dict(row)


CurrentUser = Annotated[dict, Depends(get_current_user)]


@router.post("/signup", status_code=status.HTTP_201_CREATED)
def signup(payload: SignupRequest, db: Db):
    now = utcnow()
    try:
        duplicate = db.execute(
            "SELECT 1 FROM users WHERE lower(username)=? OR lower(email)=? LIMIT 1",
            (payload.username.lower(), payload.email.lower()),
        ).fetchone()
        if duplicate:
            raise HTTPException(409, "An account with that username or email already exists")
        inserted = db.execute(
            "INSERT INTO users(username,email,hashed_password,created_at) VALUES(?,?,?,?) RETURNING id",
            (payload.username, payload.email.lower(), hash_password(payload.password), now),
        ).fetchone()
        db.commit()
    except Exception as exc:
        db.rollback()
        if "UNIQUE" in str(exc).upper():
            raise HTTPException(409, "An account with that username or email already exists") from None
        raise
    row = db.execute("SELECT id,username,email,created_at FROM users WHERE id=?", (inserted["id"],)).fetchone()
    return dict(row)


@router.post("/login")
def login(payload: LoginRequest, db: Db):
    user = db.execute("SELECT * FROM users WHERE lower(email)=?", (payload.email.lower(),)).fetchone()
    if user is None or not verify_password(payload.password, user["hashed_password"]):
        raise HTTPException(401, "Invalid email or password")
    pair = _issue_pair(db, user["id"])
    db.commit()
    return pair


@router.post("/refresh")
def refresh(payload: RefreshRequest, db: Db):
    claims = decode_token(payload.refresh_token, "refresh")
    db.execute("BEGIN IMMEDIATE")
    lock_clause = " FOR UPDATE" if getattr(db, "is_postgres", False) else ""
    token = db.execute("SELECT * FROM refresh_tokens WHERE jti=?" + lock_clause,
                       (claims.get("jti"),)).fetchone()
    if token is None:
        db.rollback()
        raise HTTPException(401, "Invalid refresh token")
    if token["revoked"]:
        db.execute("UPDATE refresh_tokens SET revoked=1 WHERE family_id=?", (token["family_id"],))
        db.commit()
        raise HTTPException(401, "Refresh token reuse detected. Please sign in again.")
    expiry = token["expires_at"] if isinstance(token["expires_at"], datetime) else datetime.fromisoformat(token["expires_at"])
    if expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    if expiry < datetime.now(timezone.utc):
        db.rollback()
        raise HTTPException(401, "Refresh token has expired")
    db.execute("UPDATE refresh_tokens SET revoked=1 WHERE jti=?", (token["jti"],))
    pair = _issue_pair(db, token["user_id"], token["family_id"])
    db.commit()
    return pair


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(payload: RefreshRequest, db: Db):
    try:
        claims = decode_token(payload.refresh_token, "refresh")
    except HTTPException:
        return Response(status_code=204)
    db.execute("UPDATE refresh_tokens SET revoked=1 WHERE family_id=?", (claims.get("fid"),))
    db.commit()
    return Response(status_code=204)


@router.get("/me")
def me(user: CurrentUser):
    return {key: user[key] for key in ("id", "username", "email", "created_at")}


@router.post("/forgot-password")
def forgot_password(payload: dict, db: Db):
    email = str(payload.get("email", "")).lower()
    user = db.execute("SELECT id,email FROM users WHERE lower(email)=?", (email,)).fetchone()
    reset_token = None
    if user:
        reset_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(reset_token.encode()).hexdigest()
        db.execute("UPDATE password_reset_tokens SET used=1 WHERE user_id=? AND used=FALSE", (user["id"],))
        db.execute(
            "INSERT INTO password_reset_tokens(user_id,token_hash,expires_at,used) VALUES(?,?,?,FALSE)",
            (user["id"], token_hash, datetime.now(timezone.utc) + timedelta(minutes=RESET_MINUTES)),
        )
        db.commit()
        logger.info("Password reset link for %s: %s/index.html?reset_token=%s", user["email"], FRONTEND_URL, reset_token)
    result = {"message": "If an account with that email exists, a password reset link has been sent."}
    if EXPOSE_RESET_TOKEN:
        result["reset_token"] = reset_token
    return result


@router.post("/reset-password")
def reset_password(payload: ResetRequest, db: Db):
    token_hash = hashlib.sha256(payload.token.encode()).hexdigest()
    row = db.execute(
        "SELECT * FROM password_reset_tokens WHERE token_hash=? AND used=FALSE", (token_hash,)
    ).fetchone()
    if row is None:
        raise HTTPException(400, "Reset link is invalid or has expired")
    expiry = row["expires_at"] if isinstance(row["expires_at"], datetime) else datetime.fromisoformat(row["expires_at"])
    if expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    if expiry < datetime.now(timezone.utc):
        raise HTTPException(400, "Reset link is invalid or has expired")
    db.execute("UPDATE users SET hashed_password=? WHERE id=?", (hash_password(payload.new_password), row["user_id"]))
    db.execute("UPDATE password_reset_tokens SET used=TRUE WHERE id=?", (row["id"],))
    db.execute("UPDATE refresh_tokens SET revoked=1 WHERE user_id=?", (row["user_id"],))
    db.commit()
    return {"message": "Password updated. You can now sign in."}
