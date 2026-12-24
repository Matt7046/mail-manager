"""Self service with current-password confirmation. Never export secrets or passkey material."""
from datetime import datetime, timezone
from fastapi import HTTPException, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from protected_fields import reveal
import json


class Confirm(BaseModel):
    master_password: str = Field(min_length=1, max_length=4096)


class Change(Confirm):
    new_password: str = Field(min_length=12, max_length=72)


def attach_privacy(router, db, sessions, authenticate, passwords, key_for, *, mail):
    field = "password_hash" if mail else "master_password"

    @router.post("/auth/privacy/change")
    async def change(body: Change, response: Response):
        owner = sessions.require()
        row = await authenticate(owner, body.master_password)
        if (len(body.new_password.encode()) > 72 or not body.new_password.strip()
                or passwords.verify(body.new_password, row[field])):
            raise HTTPException(400, "Usa una password diversa di almeno 12 caratteri, massimo 72 byte.")
        encoded = await run_in_threadpool(passwords.hash, body.new_password)
        update = {"$set": {field: encoded}}
        if not mail:
            update["$unset"] = dict.fromkeys(("recovery_proof", "recovery_sent", "recovery_until", "recovery_tries"), "")
        result = await db.users.update_one({"_id": row["_id"], "email": owner, field: row[field]}, update)
        if not result.modified_count:
            raise HTTPException(409, "Accesso cambiato. Accedi di nuovo.")
        sessions.revoke_user(owner)
        sessions.issue(response, owner)
        return {"ok": True}

    @router.post("/auth/privacy/export")
    async def export(body: Confirm):
        owner = sessions.require()
        user = await authenticate(owner, body.master_password)
        key = key_for(owner)
        scope = {"user_email": owner} if mail else {"owner_email": owner}
        generic = {"account": owner, "created_at": user.get("created_at"),
                   "exported_at": datetime.now(timezone.utc), "format": 1}
        sources = [
            ("accounts", "address provider type created_at last_sync_at"),
            ("rules", "name action action_value enabled created_at"),
            ("messages", "subject from_addr to_addrs cc_addrs date folder is_pec flags"),
            ("outbox", "status created_at as_pec"),
        ] if mail else [
            ("password_entries", "account_name username url category tags created_at updated_at")
        ]

        async def generate():
            yield json.dumps(generic, default=str)[:-1]
            for name, fields in sources:
                keys = fields.split()
                projection = {f: 1 for k in keys for f in (k, k + "_sealed_v1")}
                yield ', "' + name + '": ['
                first = True
                async for record in db[name].find(scope, projection).batch_size(50):
                    row = reveal(record, key)
                    item = {k: row[k] for k in keys if k in row}
                    yield ("" if first else ",") + json.dumps(item, default=str)
                    first = False
                yield "]"
            yield "}"

        return StreamingResponse(generate(), media_type="application/json", headers={
            "Content-Disposition": 'attachment; filename="dati-personali.json"', "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        })
