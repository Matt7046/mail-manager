"""Opaque, process-local browser sessions. Run one worker per service.
A service restart invalidates all sessions. No credential is stored in this cache.
"""
from collections import OrderedDict
from contextvars import ContextVar
from hashlib import sha256
from secrets import token_urlsafe
from time import monotonic

from fastapi import HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

IDLE = 30 * 60
LIFETIME = 8 * 3600
LIMIT = 4096


class Sessions:
    def __init__(self, app, router, service):
        self.cookie = "__Host-" + service + "-session"
        self.origin = "https://" + service + ".colorsdev.tech"
        self.active = OrderedDict()
        self.push_store = None
        self.current = ContextVar("current_session", default=None)
        app.middleware("http")(self.guard)
        router.add_api_route("/auth/session", self.info, methods=["GET"])
        router.add_api_route("/auth/logout", self.logout, methods=["POST"])

        @app.exception_handler(RequestValidationError)
        async def invalid(request, exc):
            # Validation errors can contain the submitted secrets.
            return JSONResponse({"detail": "Campi mancanti o non validi"}, status_code=422)

    async def guard(self, request: Request, call_next):
        origin = request.headers.get("origin")
        if origin and origin != self.origin:
            return JSONResponse({"detail": "Origine non consentita"}, status_code=403)
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            if request.headers.get("x-colors-app") != "1":
                return JSONResponse({"detail": "Aggiorna l'applicazione"}, status_code=403)
        if any(k.lower() in {"master_password", "password"} for k in request.query_params):
            return JSONResponse({"detail": "Aggiorna l'applicazione"}, status_code=400)
        raw = request.cookies.get(self.cookie)
        key = sha256(raw.encode()).digest() if raw else None
        context = self.current.set(key)
        try:
            response = await call_next(request)
            response.headers["Cache-Control"] = "private, no-store"
            response.headers["Referrer-Policy"] = "no-referrer"
            return response
        finally:
            self.current.reset(context)

    def issue(self, response: Response, email: str):
        self.active.pop(self.current.get(), None)
        now = monotonic()
        while self.active:
            _, last, maximum = next(iter(self.active.values()))
            if len(self.active) < LIMIT and now < min(last + IDLE, maximum):
                break
            self.active.popitem(last=False)
        token = token_urlsafe(32)
        self.active[sha256(token.encode()).digest()] = (email.lower(), now, now + LIFETIME)
        response.set_cookie(self.cookie, token, max_age=LIFETIME, path="/", secure=True,
                            httponly=True, samesite="strict")

    def require(self, email=None):
        key = self.current.get()
        record = self.active.get(key)
        now = monotonic()
        if not record or now >= min(record[1] + IDLE, record[2]):
            self.active.pop(key, None)
            raise HTTPException(401, "Sessione scaduta. Accedi di nuovo.")
        owner = record[0]
        if email is not None and owner != email.lower():
            raise HTTPException(403, "Account diverso dalla sessione")
        self.active[key] = (owner, now, record[2])
        self.active.move_to_end(key)
        return owner

    def revoke_user(self, email):
        for key, record in list(self.active.items()):
            if record[0] == email.lower():
                self.active.pop(key, None)

    def can_notify(self, binding, owner):
        """Do not refresh idle time when the background worker checks a subscription."""
        if not isinstance(binding, bytes):
            return False
        row = self.active.get(binding)
        return bool(row and row[0] == owner and monotonic() < min(row[1] + IDLE, row[2]))

    async def info(self):
        return {"email": self.require()}

    async def logout(self, response: Response):
        key = self.current.get()
        row = self.active.pop(key, None)
        if key and row and self.push_store is not None:
            import asyncio
            import logging
            try:
                await asyncio.wait_for(self.push_store.delete_many(
                    {"user_email": row[0], "session_binding": key}), timeout=2)
            except Exception:
                # The revoked key cannot pass can_notify. The TTL handles stale metadata.
                logging.getLogger(__name__).warning("Cleanup of push metadata deferred")
        response.delete_cookie(self.cookie, path="/", secure=True, httponly=True, samesite="strict")
        return {"ok": True}
