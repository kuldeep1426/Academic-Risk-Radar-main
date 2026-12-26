import hashlib
import secrets
import re
from datetime import timedelta
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field, field_validator
from core import (db, now_utc, now_iso, hash_password, verify_password, set_auth_cookies, clear_auth_cookies,
                  decode_token, get_current_user, audit, new_id)
from emailer import send_email, reset_email_html
import os

router = APIRouter(prefix="/auth", tags=["auth"])
MAX_ATTEMPTS = 5
LOCK_MINUTES = 15
EMAIL_MAX_ATTEMPTS = 10


def client_ip(request: Request) -> str:
    xff = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
    return xff[-1] if xff else (request.client.host if request.client else "x")


def validate_pw(v: str) -> str:
    if len(v) < 8 or not re.search(r"[A-Za-z]", v) or not re.search(r"\d", v):
        raise ValueError("Password must be at least 8 characters and include letters and numbers")
    return v


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


class ForgotIn(BaseModel):
    email: EmailStr


class ResetIn(BaseModel):
    token: str = Field(min_length=10, max_length=200)
    password: str

    _v = field_validator("password")(lambda cls, v: validate_pw(v))


class ChangeIn(BaseModel):
    current_password: str
    new_password: str

    _v = field_validator("new_password")(lambda cls, v: validate_pw(v))


class ProfileIn(BaseModel):
    name: str = Field(min_length=2, max_length=100)


def public_user(u):
    return {k: u.get(k) for k in ("id", "email", "name", "role", "faculty_id", "student_id", "active", "last_login")}


@router.post("/login")
async def login(body: LoginIn, request: Request, response: Response):
    email = body.email.lower()
    key = f"{client_ip(request)}:{email}"
    ekey = f"email:{email}"
    rec = await db.login_attempts.find_one({"key": key}, {"_id": 0})
    erec = await db.login_attempts.find_one({"key": ekey}, {"_id": 0})
    if any(r and r.get("locked_until") and r["locked_until"] > now_iso() for r in (rec, erec)):
        raise HTTPException(429, "Too many failed attempts. Try again in 15 minutes.")
    user = await db.users.find_one({"email": email}, {"_id": 0})
    if not user or not verify_password(body.password, user.get("password_hash", "")):
        count = (rec or {}).get("count", 0) + 1
        upd = {"count": count}
        if count >= MAX_ATTEMPTS:
            upd = {"count": 0, "locked_until": (now_utc() + timedelta(minutes=LOCK_MINUTES)).isoformat()}
        await db.login_attempts.update_one({"key": key}, {"$set": upd}, upsert=True)
        ecount = (erec or {}).get("count", 0) + 1
        eupd = {"count": 0, "locked_until": (now_utc() + timedelta(minutes=LOCK_MINUTES)).isoformat()} if ecount >= EMAIL_MAX_ATTEMPTS else {"count": ecount}
        await db.login_attempts.update_one({"key": ekey}, {"$set": eupd}, upsert=True)
        raise HTTPException(401, "Invalid email or password")
    if not user.get("active"):
        raise HTTPException(403, "This account has been deactivated. Contact your administrator.")
    await db.login_attempts.delete_many({"key": {"$in": [key, ekey]}})
    await db.users.update_one({"id": user["id"]}, {"$set": {"last_login": now_iso()}})
    set_auth_cookies(response, user["id"])
    return public_user(user)


@router.post("/logout")
async def logout(response: Response):
    clear_auth_cookies(response)
    return {"ok": True}


@router.post("/refresh")
async def refresh(request: Request, response: Response):
    token = request.cookies.get("refresh_token")
    if not token:
        raise HTTPException(401, "Not authenticated")
    payload = decode_token(token, "refresh")
    user = await db.users.find_one({"id": payload["sub"]}, {"_id": 0})
    if not user or not user.get("active"):
        raise HTTPException(401, "Account inactive or not found")
    set_auth_cookies(response, user["id"])
    return public_user(user)


@router.get("/me")
async def me(user=Depends(get_current_user)):
    return public_user(user)


def app_origin(request: Request):
    origin = request.headers.get("origin") or ""
    if origin.startswith("https://"):
        return origin
    return os.environ["APP_URL"]


async def issue_reset(user, origin, purpose="reset"):
    token = secrets.token_urlsafe(32)
    await db.password_resets.insert_one({
        "id": new_id(), "user_id": user["id"], "token_hash": hashlib.sha256(token.encode()).hexdigest(),
        "expires_at": (now_utc() + timedelta(minutes=60)).isoformat(), "used": False, "created_at": now_iso(),
    })
    link = f"{origin}/reset-password?token={token}"
    subject = "Set up your Academic Risk Radar password" if purpose == "setup" else "Reset your Academic Risk Radar password"
    return await send_email(to=user["email"], subject=subject, html=reset_email_html(user["name"], link, purpose))


@router.post("/forgot-password")
async def forgot(body: ForgotIn, request: Request):
    user = await db.users.find_one({"email": body.email.lower(), "active": True}, {"_id": 0})
    if user:
        recent = await db.password_resets.count_documents({"user_id": user["id"], "created_at": {"$gte": (now_utc() - timedelta(minutes=15)).isoformat()}})
        if recent < 3:
            await issue_reset(user, app_origin(request))
    return {"message": "If an account exists for that email, a reset link has been sent."}


@router.post("/reset-password")
async def reset(body: ResetIn):
    th = hashlib.sha256(body.token.encode()).hexdigest()
    rec = await db.password_resets.find_one({"token_hash": th, "used": False}, {"_id": 0})
    if not rec or rec["expires_at"] < now_iso():
        raise HTTPException(400, "This reset link is invalid or has expired")
    await db.users.update_one({"id": rec["user_id"]}, {"$set": {"password_hash": hash_password(body.password)}})
    await db.password_resets.update_many({"user_id": rec["user_id"]}, {"$set": {"used": True}})
    user = await db.users.find_one({"id": rec["user_id"]}, {"_id": 0})
    await audit(user, "password_reset", "user", rec["user_id"], "Password reset via email link")
    return {"message": "Password updated. You can now sign in."}


@router.post("/change-password")
async def change_password(body: ChangeIn, user=Depends(get_current_user)):
    full = await db.users.find_one({"id": user["id"]}, {"_id": 0})
    if not verify_password(body.current_password, full["password_hash"]):
        raise HTTPException(400, "Current password is incorrect")
    await db.users.update_one({"id": user["id"]}, {"$set": {"password_hash": hash_password(body.new_password)}})
    await audit(user, "password_change", "user", user["id"], "Changed own password")
    return {"message": "Password changed"}


@router.put("/profile")
async def update_profile(body: ProfileIn, user=Depends(get_current_user)):
    await db.users.update_one({"id": user["id"]}, {"$set": {"name": body.name}})
    if user.get("faculty_id"):
        await db.faculty.update_one({"id": user["faculty_id"]}, {"$set": {"name": body.name}})
    await audit(user, "update", "user", user["id"], "Updated own profile name")
    return {**public_user(user), "name": body.name}
