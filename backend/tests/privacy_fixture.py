"""Use a fresh disposable MongoDB on loopback with PYTHONPATH=. python tests/privacy_fixture.py"""
import asyncio
import json
from uuid import uuid4
from fastapi import APIRouter, HTTPException, Response
from cryptography.fernet import Fernet
from motor.motor_asyncio import AsyncIOMotorClient
from passlib.context import CryptContext
from protected_fields import FIELDS, reveal
from migrate_fields import plan
from privacy_controls import Change, Confirm, attach_privacy
from unittest.mock import Mock


async def run():
    client = AsyncIOMotorClient("mongodb://127.0.0.1:27017", serverSelectionTimeoutMS=5000)
    db = client["fixture_" + uuid4().hex]
    owner = "demo@example.invalid"
    mail = 'subject' in FIELDS
    coll = db.messages if mail else db.password_entries
    column = "user_email" if mail else "owner_email"
    label = "subject" if mail else "account_name"
    field = "password_hash" if mail else "master_password"
    auth = CryptContext(schemes=["bcrypt"], bcrypt__rounds=5)
    cred = "fixture-test-secret"
    await db.users.insert_one({"email": owner, field: auth.hash(cred)})
    sessions = Mock()
    sessions.require.return_value = owner
    key = Fernet.generate_key()
    await coll.insert_one({column:"other@example.invalid", label:"outside"})
    original = {column:owner, label:"example", FIELDS[-1]:None,
                "password":"sensitive", "nested":{"raw":"$something"}}
    await coll.insert_one(original)
    query, update = plan(original, key)
    await coll.update_one({"_id":original["_id"]}, {"$set": {"nested.raw": "concurrent"}})
    assert (await coll.update_one(query,update)).matched_count == 0
    current = await coll.find_one({"_id":original["_id"]})
    assert (await coll.update_one(*plan(current,key))).modified_count == 1
    after = await coll.find_one({"_id":original["_id"]})
    assert plan(after,key) is None and reveal(after,key) == current
    assert (await coll.find_one({column:"other@example.invalid"}))[label] == "outside"

    async def verify(email, secret):
        record = await db.users.find_one({"email":email})
        if not auth.verify(secret,record[field]):
            raise HTTPException(401)
        return record

    router = APIRouter()
    attach_privacy(router, db, sessions, verify, auth, lambda _: key, mail=mail)
    calls = {route.path.split("/")[-1]:route.endpoint for route in router.routes}
    try:
        await calls["export"](Confirm(master_password="invalid"))
        raise AssertionError("Expected password check")
    except HTTPException as error:
        assert error.status_code == 401
    result = await calls["export"](Confirm(master_password=cred))
    data = "".join([x async for x in result.body_iterator])
    assert len(json.loads(data)[coll.name]) == 1
    assert "outside" not in data and "sensitive" not in data
    assert json.loads(data)[coll.name][0][label]=="example"
    await calls["change"](Change(master_password=cred,new_password="different-fixture"), Response())
    await verify(owner, "different-fixture")
    sessions.revoke_user.assert_called_once_with(owner)
    print("Private export, password change, schema and concurrent writes OK")
    client.close()


if __name__ == "__main__":
    asyncio.run(run())
