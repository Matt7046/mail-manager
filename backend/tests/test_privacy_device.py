"""Isolated API tests. Needs pytest, httpx and mongomock-motor. No production config."""
import asyncio
from datetime import datetime, timedelta
from types import SimpleNamespace
from pathlib import Path
import sys

import pytest
from fastapi import FastAPI, APIRouter, HTTPException, Response
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sessions import Sessions
from privacy_controls import attach_privacy, expire_metadata

MAIL = (Path(__file__).resolve().parents[1] / "push_notify.py").exists()
SERVICE = "mail" if MAIL else "password"
FIELD = "password_hash" if MAIL else "master_password"
OWNER = "dummy@example.invalid"
SAMPLE = "only-for-local-tests"


@pytest.fixture
def fixture():
    db = AsyncMongoMockClient().fixture
    app, api = FastAPI(), APIRouter()
    sessions = Sessions(app, api, SERVICE)
    if MAIL:
        sessions.push_store = db.push_subscriptions

    async def verify(owner, value):
        row = await db.users.find_one({"email": owner})
        if not row or value != row[FIELD]:
            raise HTTPException(401)
        return row

    @api.post("/fixture")
    async def signin(response: Response):
        sessions.issue(response, OWNER)
        return {"ok": True}

    passwords = SimpleNamespace(verify=lambda a, b: a == b, hash=lambda v: v)
    attach_privacy(api, db, sessions, verify, passwords, None, mail=MAIL)
    app.include_router(api)
    asyncio.run(db.users.insert_one({"email": OWNER, FIELD: SAMPLE}))
    with TestClient(app, base_url=sessions.origin, headers={"X-Colors-App": "1"}) as client:
        yield client, db, sessions


def test_device_lifecycle(fixture):
    c, db, sessions = fixture
    def enroll():
        return c.post("/auth/device/enroll", json={"master_password": SAMPLE})
    def unlock(token):
        return c.post("/auth/device/unlock", json={"token": token})
    assert enroll().status_code == 401
    assert c.post("/fixture").status_code == 200
    assert c.post("/auth/device/enroll", json={"master_password": "wrong"}).status_code == 401
    response = enroll()
    token = response.json()["token"]
    assert "no-store" in response.headers["Cache-Control"]
    assert token not in str(asyncio.run(db.users.find_one({})))
    assert c.post("/auth/logout").is_success
    assert unlock(token).json() == {"email": OWNER}
    assert c.get("/auth/session").json()["email"] == OWNER
    replacement = enroll().json()["token"]
    assert unlock(token).status_code == 401
    assert c.post("/auth/device/revoke").is_success
    assert unlock(replacement).status_code == 401
    last = enroll().json()["token"]
    old = {"master_password": SAMPLE, "new_password": SAMPLE}
    assert c.post("/auth/privacy/change", json=old).status_code == 400
    old["new_password"] += "-changed"
    assert c.post("/auth/privacy/change", json=old).is_success
    assert unlock(last).status_code == 401


def test_expiry_preserves_accounts(fixture):
    c, db, sessions = fixture
    c.post("/fixture")
    token = c.post("/auth/device/enroll", json={"master_password": SAMPLE}).json()["token"]
    now = datetime.utcnow()
    old, future = now - timedelta(minutes=11), now + timedelta(minutes=1)
    async def seed():
        await db.users.update_one({"email": OWNER}, {"$set": {
            "device_until": old, "recovery_until": old, "recovery_proof": "old"}})
        await db.users.insert_one({"email": "second@example.invalid", "device_until": future,
            "device_digest": "new", "recovery_until": future, "recovery_proof": "new"})
    asyncio.run(seed())
    assert c.post("/auth/device/unlock", json={"token": token}).status_code == 401
    asyncio.run(expire_metadata(db, MAIL, now))
    current = asyncio.run(db.users.find_one({"email": OWNER}))
    assert current[FIELD] == SAMPLE and "device_digest" not in current
    if not MAIL:
        assert "recovery_proof" not in current
    assert asyncio.run(db.users.count_documents({})) == 2
    assert asyncio.run(db.users.count_documents({"device_digest": "new", "recovery_proof": "new"})) == 1


def test_push_logout_preserves_other_sessions(fixture):
    c, db, sessions = fixture
    c.post("/fixture")
    first = next(iter(sessions.active))
    c.cookies.clear()
    c.post("/fixture")
    second = list(sessions.active)[1]
    assert not sessions.can_notify(first, "someone@example.invalid")
    assert not sessions.can_notify(None, OWNER)
    for binding in (first, second):
        assert sessions.can_notify(binding, OWNER)
        asyncio.run(db.push_subscriptions.insert_one({"user_email": OWNER, "session_binding": binding}))
    assert c.post("/auth/logout").is_success
    assert not sessions.can_notify(second, OWNER)
    assert sessions.can_notify(first, OWNER)
    assert asyncio.run(db.push_subscriptions.count_documents({})) == 1
    assert asyncio.run(db.push_subscriptions.find_one({}))["session_binding"] == first
    sessions.revoke_user(OWNER)
    assert not sessions.can_notify(first, OWNER)


def test_disconnect_needs_password_and_revokes_other_session(fixture):
    c, db, sessions = fixture
    c.post("/fixture")
    proof = {"master_password": SAMPLE}
    token = c.post("/auth/device/enroll", json=proof).json()["token"]
    c.cookies.clear()
    c.post("/fixture")
    assert len(sessions.active) == 2
    assert c.post("/auth/privacy/disconnect", json={"master_password": "wrong"}).status_code == 401
    assert len(sessions.active) == 2
    assert c.post("/auth/privacy/disconnect", json=proof).is_success
    assert len(sessions.active) == 1 and c.get("/auth/session").is_success
    assert c.post("/auth/device/unlock", json={"token": token}).status_code == 401
    assert asyncio.run(db.users.find_one({}))[FIELD] == SAMPLE
