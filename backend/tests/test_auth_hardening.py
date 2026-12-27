"""Verification links expire and can be resent; reset links work once and sign out every session."""
import asyncio
import uuid
from datetime import datetime, timedelta, timezone

import jwt
import pyotp
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, update

from app.config import settings
from app.dependencies import async_session
from app.main import app
from app.models.base import User
from app.rate_limit import limiter
from app.services import email_service
from app.services.auth_service import (
    create_access_token,
    create_oauth_state,
    create_password_reset_token,
    hash_password,
)

BASE = "http://test"
PASSWORD = "Pass123456!"
NEW_PASSWORD = "NewPass789!"
GENERIC_RESEND = "If that account still needs verifying, a new link is on its way. We send at most one a minute."


@pytest.fixture(autouse=True)
def _fresh_rate_limits():
    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture
def sent(monkeypatch):
    """Record the emails the routes send instead of sending them."""
    outbox: dict[str, list] = {"verification": [], "reset": []}
    monkeypatch.setattr(email_service, "send_verification_email", lambda to, token: outbox["verification"].append((to, token)))
    monkeypatch.setattr(email_service, "send_password_reset_email", lambda to, token: outbox["reset"].append((to, token)))
    return outbox


async def _make_user(*, verified: bool, token: str | None = None, sent_at: datetime | None = None, totp: str | None = None):
    user = User(
        email=f"auth-hardening-{uuid.uuid4()}@example.com",
        hashed_password=hash_password(PASSWORD),
        is_verified=verified,
        verification_token=token,
        verification_sent_at=sent_at,
        totp_secret=totp,
    )
    async with async_session() as db:
        db.add(user)
        await db.commit()
        return user.id, user.email


async def _user(user_id) -> User:
    async with async_session() as db:
        return (await db.execute(select(User).where(User.id == user_id))).scalar_one()


@pytest.fixture
async def cleanup():
    ids: list = []
    yield ids
    async with async_session() as db:
        for user_id in ids:
            row = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
            if row:
                await db.delete(row)
        await db.commit()


def _now() -> datetime:
    # The users table stores naive UTC timestamps.
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url=BASE)


def _ver(token: str) -> int:
    return jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])["ver"]


async def _login(client, email, password=PASSWORD):
    return await client.post("/api/v1/auth/login", json={"email": email, "password": password, "remember_me": True})


# --- Verification links ---------------------------------------------------


async def test_register_records_when_the_link_was_sent(sent, cleanup):
    email = f"auth-hardening-{uuid.uuid4()}@example.com"
    async with _client() as client:
        res = await client.post("/api/v1/auth/register", json={"email": email, "password": PASSWORD})
    assert res.status_code == 201
    async with async_session() as db:
        user = (await db.execute(select(User).where(User.email == email))).scalar_one()
    cleanup.append(user.id)
    assert user.verification_sent_at is not None
    assert sent["verification"] == [(email, user.verification_token)]


async def test_a_fresh_verification_link_works(cleanup):
    user_id, _ = await _make_user(verified=False, token="fresh-token", sent_at=_now())
    cleanup.append(user_id)
    async with _client() as client:
        res = await client.get("/api/v1/auth/verify", params={"token": "fresh-token"})
    assert res.status_code == 200
    assert (await _user(user_id)).is_verified is True


async def test_an_expired_verification_link_is_refused(cleanup):
    old = _now() - timedelta(hours=settings.VERIFICATION_EXPIRY_HOURS, minutes=1)
    user_id, _ = await _make_user(verified=False, token="old-token", sent_at=old)
    cleanup.append(user_id)
    async with _client() as client:
        res = await client.get("/api/v1/auth/verify", params={"token": "old-token"})
    assert res.status_code == 400
    assert "expired" in res.json()["detail"]
    assert (await _user(user_id)).is_verified is False


async def test_resend_replaces_the_link_and_the_old_one_stops_working(sent, cleanup):
    old = _now() - timedelta(seconds=settings.VERIFICATION_RESEND_COOLDOWN_S + 5)
    user_id, email = await _make_user(verified=False, token="first-token", sent_at=old)
    cleanup.append(user_id)
    async with _client() as client:
        res = await client.post("/api/v1/auth/resend-verification", json={"email": email.upper()})
        assert res.status_code == 200
        assert res.json()["message"] == GENERIC_RESEND
        stale = await client.get("/api/v1/auth/verify", params={"token": "first-token"})
    assert stale.status_code == 400
    user = await _user(user_id)
    assert user.verification_token not in (None, "first-token")
    assert user.verification_sent_at > old
    assert sent["verification"] == [(email, user.verification_token)]


@pytest.mark.parametrize("case", ["unknown", "verified", "cooldown"])
async def test_resend_gives_the_same_reply_and_sends_nothing(case, sent, cleanup):
    if case == "unknown":
        email = f"nobody-{uuid.uuid4()}@example.com"
    elif case == "verified":
        user_id, email = await _make_user(verified=True)
        cleanup.append(user_id)
    else:
        user_id, email = await _make_user(verified=False, token="recent-token", sent_at=_now() - timedelta(seconds=5))
        cleanup.append(user_id)
    async with _client() as client:
        res = await client.post("/api/v1/auth/resend-verification", json={"email": email})
    assert res.status_code == 200
    assert res.json()["message"] == GENERIC_RESEND
    assert sent["verification"] == []


# --- Reset links and sessions ---------------------------------------------


async def test_a_reset_link_works_once(sent, cleanup):
    user_id, email = await _make_user(verified=True)
    cleanup.append(user_id)
    async with _client() as client:
        await client.post("/api/v1/auth/forgot-password", json={"email": email})
        [(_, token)] = sent["reset"]
        first = await client.post("/api/v1/auth/reset-password", json={"token": token, "new_password": NEW_PASSWORD})
        second = await client.post("/api/v1/auth/reset-password", json={"token": token, "new_password": PASSWORD})
    assert first.status_code == 200
    assert second.status_code == 400
    assert second.json()["detail"] == "Invalid or expired reset link"
    assert (await _user(user_id)).token_version == 1


async def test_a_reset_signs_out_existing_sessions(cleanup):
    user_id, email = await _make_user(verified=True)
    cleanup.append(user_id)
    async with _client() as client:
        tokens = (await _login(client, email)).json()
        headers = {"Authorization": f"Bearer {tokens['access_token']}"}
        assert (await client.get("/api/v1/auth/me", headers=headers)).status_code == 200

        reset = create_password_reset_token(user_id, 0)
        assert (await client.post("/api/v1/auth/reset-password", json={"token": reset, "new_password": NEW_PASSWORD})).status_code == 200

        assert (await client.get("/api/v1/auth/me", headers=headers)).status_code == 401
        assert (await client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})).status_code == 401


async def test_signing_in_after_a_reset_mints_working_version_one_tokens(cleanup):
    user_id, email = await _make_user(verified=True)
    cleanup.append(user_id)
    async with _client() as client:
        reset = create_password_reset_token(user_id, 0)
        assert (await client.post("/api/v1/auth/reset-password", json={"token": reset, "new_password": NEW_PASSWORD})).status_code == 200
        assert (await _login(client, email)).status_code == 401

        tokens = (await _login(client, email, NEW_PASSWORD)).json()
        assert _ver(tokens["access_token"]) == 1 and _ver(tokens["refresh_token"]) == 1
        assert (await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})).status_code == 200

        refreshed = await client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
        assert refreshed.status_code == 200
        body = refreshed.json()
        assert _ver(body["access_token"]) == 1 and _ver(body["refresh_token"]) == 1
        assert (await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"})).status_code == 200


async def test_two_factor_sign_in_carries_the_current_version(cleanup):
    secret = pyotp.random_base32()
    user_id, email = await _make_user(verified=True, totp=secret)
    cleanup.append(user_id)
    async with async_session() as db:
        await db.execute(update(User).where(User.id == user_id).values(token_version=3))
        await db.commit()
    async with _client() as client:
        res = await client.post(
            "/api/v1/auth/login/2fa",
            json={"email": email.upper(), "password": PASSWORD, "code": pyotp.TOTP(secret).now()},
        )
        assert res.status_code == 200
        access = res.json()["access_token"]
        assert _ver(access) == 3
        assert (await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access}"})).status_code == 200


async def test_forgot_password_link_carries_the_current_version(sent, cleanup):
    user_id, email = await _make_user(verified=True)
    cleanup.append(user_id)
    async with async_session() as db:
        await db.execute(update(User).where(User.id == user_id).values(token_version=2))
        await db.commit()
    async with _client() as client:
        known = await client.post("/api/v1/auth/forgot-password", json={"email": email.upper()})
        unknown = await client.post("/api/v1/auth/forgot-password", json={"email": "absent@example.com"})
    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json() == {"message": "If an account exists for that email, a reset link has been sent."}
    [(recipient, token)] = sent["reset"]
    assert recipient == email
    assert _ver(token) == 2


async def test_a_token_without_a_version_still_works_for_a_version_zero_account(cleanup):
    user_id, _ = await _make_user(verified=True)
    cleanup.append(user_id)
    legacy = jwt.encode(
        {"sub": str(user_id), "exp": datetime.now(timezone.utc) + timedelta(minutes=5), "type": "access"},
        settings.JWT_SECRET,
        algorithm="HS256",
    )
    async with _client() as client:
        res = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {legacy}"})
    assert res.status_code == 200


async def test_a_short_new_password_is_still_refused(cleanup):
    user_id, _ = await _make_user(verified=True)
    cleanup.append(user_id)
    async with _client() as client:
        res = await client.post(
            "/api/v1/auth/reset-password",
            # Six characters with an upper-case and lower-case letter, a number and a special character:
            # only the length rule is broken.
            json={"token": create_password_reset_token(user_id, 0), "new_password": NEW_PASSWORD[:2] + NEW_PASSWORD[-4:]},
        )
    assert res.status_code == 422
    assert (await _user(user_id)).token_version == 0


async def test_a_resend_waits_for_the_account_row_lock_so_two_at_once_send_one_link(sent, cleanup):
    """Hold the row lock as a concurrent resend would, then commit a fresh link: the waiting request must
    see it and send nothing. Without the lock the request would pass the cooldown on stale data."""
    from tests.accounts import wait_until_blocked

    old = _now() - timedelta(seconds=settings.VERIFICATION_RESEND_COOLDOWN_S + 5)
    user_id, email = await _make_user(verified=False, token="first-token", sent_at=old)
    cleanup.append(user_id)
    async with _client() as client:
        async with async_session() as locker:
            await locker.execute(select(User).where(User.id == user_id).with_for_update())
            request = asyncio.create_task(client.post("/api/v1/auth/resend-verification", json={"email": email.upper()}))
            assert await wait_until_blocked(request, locker)
            await locker.execute(
                update(User).where(User.id == user_id).values(verification_token="other-token", verification_sent_at=_now())
            )
            await locker.commit()
        res = await request
    assert res.status_code == 200
    assert sent["verification"] == []
    assert (await _user(user_id)).verification_token == "other-token"


async def test_an_access_token_for_a_deleted_account_is_refused():
    user_id, _ = await _make_user(verified=True)
    token = create_access_token(user_id, 0)
    async with async_session() as db:
        await db.delete(await db.get(User, user_id))
        await db.commit()
    async with _client() as client:
        res = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 401


async def test_a_reset_token_is_not_a_sign_in_token(cleanup):
    user_id, _ = await _make_user(verified=True)
    cleanup.append(user_id)
    async with _client() as client:
        res = await client.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {create_password_reset_token(user_id, 0)}"}
        )
    assert res.status_code == 401


class _GoogleReply:
    def __init__(self, body):
        self.status_code = 200
        self._body = body

    def json(self):
        return self._body


class _FakeGoogle:
    """Stands in for httpx.AsyncClient in the OAuth callback: a token, then the profile."""

    email = ""
    name = "Test"

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def post(self, *args, **kwargs):
        return _GoogleReply({"access_token": "google-access"})

    async def get(self, *args, **kwargs):
        return _GoogleReply({"email": _FakeGoogle.email, "email_verified": True, "name": _FakeGoogle.name})


async def test_the_google_callback_mints_the_current_version(monkeypatch, cleanup):
    from urllib.parse import parse_qs, urlparse

    import httpx

    user_id, email = await _make_user(verified=True)
    cleanup.append(user_id)
    async with async_session() as db:
        await db.execute(update(User).where(User.id == user_id).values(token_version=2))
        await db.commit()
    _FakeGoogle.email = email.upper()
    monkeypatch.setattr(httpx, "AsyncClient", _FakeGoogle)
    async with _client() as client:
        res = await client.get(
            "/api/v1/auth/oauth/google/callback", params={"code": "abc", "state": create_oauth_state()}
        )
        assert res.status_code in (302, 307)
        fragment = parse_qs(urlparse(res.headers["location"]).fragment)
        access, refresh = fragment["access_token"][0], fragment["refresh_token"][0]
        assert _ver(access) == 2 and _ver(refresh) == 2
        me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access}"})
    assert me.status_code == 200


async def test_google_sign_in_locks_out_a_pre_registered_password(monkeypatch, cleanup):
    """Someone who registered the victim's email first must lose their password once Google proves the owner."""
    from urllib.parse import parse_qs, urlparse

    import httpx

    user_id, email = await _make_user(verified=False, token="squatter-link", sent_at=_now())
    cleanup.append(user_id)
    async with async_session() as db:
        await db.execute(
            update(User).where(User.id == user_id).values(display_name="Squatter", totp_pending_secret=pyotp.random_base32())
        )
        await db.commit()
    old_token = create_access_token(user_id, (await _user(user_id)).token_version)
    _FakeGoogle.email = email.upper()
    monkeypatch.setattr(httpx, "AsyncClient", _FakeGoogle)
    async with _client() as client:
        res = await client.get(
            "/api/v1/auth/oauth/google/callback", params={"code": "abc", "state": create_oauth_state()}
        )
        assert res.status_code in (302, 307)
        fragment = parse_qs(urlparse(res.headers["location"]).fragment)
        access, refresh = fragment["access_token"][0], fragment["refresh_token"][0]
        assert _ver(access) == 1 and _ver(refresh) == 1
        owner_me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access}"})
        login = await _login(client, email)
        me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {old_token}"})

    assert owner_me.status_code == 200
    assert login.status_code == 401
    assert me.status_code == 401
    user = await _user(user_id)
    assert user.is_verified is True
    assert user.verification_token is None and user.verification_sent_at is None
    assert user.display_name == "Test"
    assert user.totp_pending_secret is None


async def test_two_factor_sign_in_refuses_an_unverified_account(cleanup):
    secret = pyotp.random_base32()
    user_id, email = await _make_user(verified=False, totp=secret)
    cleanup.append(user_id)
    async with _client() as client:
        res = await client.post(
            "/api/v1/auth/login/2fa",
            json={"email": email, "password": PASSWORD, "code": pyotp.TOTP(secret).now()},
        )
    assert res.status_code == 403
    assert res.json()["detail"] == "Please verify your email before signing in"


async def test_two_factor_sign_in_without_two_factor_is_refused_not_a_crash(cleanup):
    user_id, email = await _make_user(verified=True)
    cleanup.append(user_id)
    async with _client() as client:
        res = await client.post(
            "/api/v1/auth/login/2fa", json={"email": email, "password": PASSWORD, "code": "123456"}
        )
    assert res.status_code == 401
    assert res.json()["detail"] == "Invalid 2FA code"


@pytest.mark.parametrize("existing", [False, True], ids=["new account", "unverified account"])
async def test_google_sign_in_accepts_a_name_longer_than_the_column(monkeypatch, cleanup, existing):
    """A Google name past the 100-character column is cut to fit rather than failing the sign-in."""
    import httpx

    if existing:
        user_id, email = await _make_user(verified=False)
        cleanup.append(user_id)
    else:
        email = f"auth-hardening-{uuid.uuid4()}@example.com"
    _FakeGoogle.email = email.upper()
    monkeypatch.setattr(_FakeGoogle, "name", "N" * 150)
    monkeypatch.setattr(httpx, "AsyncClient", _FakeGoogle)
    async with _client() as client:
        res = await client.get(
            "/api/v1/auth/oauth/google/callback", params={"code": "abc", "state": create_oauth_state()}
        )
    async with async_session() as db:
        user = (await db.execute(select(User).where(User.email == email))).scalar_one()
    if not existing:
        cleanup.append(user.id)
    assert res.status_code in (302, 307)
    assert "access_token=" in res.headers["location"]
    assert user.is_verified is True
    assert user.display_name == "N" * 100


async def test_concurrent_registration_stores_one_lowercase_address(sent, cleanup):
    email = f"robin-{uuid.uuid4()}@example.com"
    async with _client() as client:
        responses = await asyncio.gather(*(
            client.post("/api/v1/auth/register", json={"email": address, "password": PASSWORD})
            for address in (email.capitalize(), email.upper())
        ))
    async with async_session() as db:
        users = (await db.scalars(select(User).where(func.lower(User.email) == email))).all()
    cleanup.extend(user.id for user in users)
    assert sorted(response.status_code for response in responses) == [201, 409]
    assert [user.email for user in users] == [email]
    assert [to for to, _ in sent["verification"]] == [email]


async def test_legacy_accounts_use_exact_spelling_then_oldest_without_password_fallback(sent, cleanup):
    email = f"Robin-{uuid.uuid4()}@example.com"
    older = User(email=email, hashed_password=hash_password(PASSWORD), is_verified=True,
                 created_at=_now() - timedelta(days=1))
    newer = User(email=email.lower(), hashed_password=hash_password(NEW_PASSWORD), is_verified=True)
    async with async_session() as db:
        db.add_all([older, newer])
        await db.commit()
        cleanup.extend([older.id, newer.id])
    async with _client() as client:
        for typed, owner, right, wrong in (
            (email, older, PASSWORD, NEW_PASSWORD),
            (email.lower(), newer, NEW_PASSWORD, PASSWORD),
            (email.upper(), older, PASSWORD, NEW_PASSWORD),
        ):
            response = await _login(client, typed, right)
            assert response.status_code == 200
            headers = {"Authorization": "Bearer " + response.json()["access_token"]}
            assert (await client.get("/api/v1/auth/me", headers=headers)).json()["email"] == owner.email
            assert (await _login(client, typed, wrong)).status_code == 401
            await client.post("/api/v1/auth/forgot-password", json={"email": typed})
            assert sent["reset"][-1][0] == owner.email
        duplicate = await client.post("/api/v1/auth/register", json={"email": email.upper(), "password": PASSWORD})
        assert duplicate.status_code == 409
        assert not sent["verification"]


async def test_login_preserves_refusals(cleanup):
    user_id, email = await _make_user(verified=False)
    cleanup.append(user_id)
    async with _client() as client:
        unknown = await _login(client, "absent@example.com")
        wrong = await _login(client, email.upper(), NEW_PASSWORD)
        unverified = await _login(client, email.upper())
    assert unknown.status_code == wrong.status_code == 401
    assert unknown.json() == wrong.json() == {"detail": "Invalid email or password"}
    assert unverified.status_code == 403
    assert unverified.json() == {"detail": "Please verify your email before signing in"}


@pytest.mark.parametrize("state", ["off", "pending", "on"])
async def test_profile_exposes_only_confirmed_two_factor_status(state, cleanup):
    user_id, _ = await _make_user(verified=True, totp=pyotp.random_base32() if state == "on" else None)
    cleanup.append(user_id)
    if state == "pending":
        async with async_session() as db:
            await db.execute(update(User).where(User.id == user_id).values(totp_pending_secret=pyotp.random_base32()))
            await db.commit()
    async with _client() as client:
        response = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {create_access_token(user_id)}"})
    assert response.status_code == 200
    assert set(response.json()) == {"email", "display_name", "created_at", "two_factor_enabled"}
    assert response.json()["two_factor_enabled"] is (state == "on")


@pytest.mark.parametrize("length", [100, 101])
async def test_display_name_limit_at_registration_and_update(length, sent, cleanup):
    name = "N" * length
    email = f"register-{uuid.uuid4()}@example.com"
    user_id, _ = await _make_user(verified=True)
    cleanup.append(user_id)
    async with AsyncClient(transport=ASGITransport(app=app, raise_app_exceptions=False), base_url=BASE) as client:
        register = await client.post("/api/v1/auth/register", json={
            "email": email, "password": PASSWORD, "display_name": name,
        })
        patch = await client.patch("/api/v1/auth/me", json={"display_name": name},
                                   headers={"Authorization": f"Bearer {create_access_token(user_id)}"})
    async with async_session() as db:
        registered = await db.scalar(select(User).where(User.email == email))
        if registered:
            cleanup.append(registered.id)
    if length == 100:
        assert (register.status_code, patch.status_code) == (201, 200)
        assert registered.display_name == (await _user(user_id)).display_name == name
    else:
        assert (register.status_code, patch.status_code) == (422, 422)
        assert registered is None and (await _user(user_id)).display_name is None


async def test_account_validation_does_not_echo_credentials():
    async with _client() as client:
        response = await client.post("/api/v1/auth/reset-password", json={"new_password": "short-private"})
    assert response.status_code == 422
    assert all("input" not in error for error in response.json()["detail"])


async def test_other_pages_keep_their_full_validation_errors(cleanup):
    user_id, _ = await _make_user(verified=True)
    cleanup.append(user_id)
    async with _client() as client:
        response = await client.post("/api/v1/housemates/", json={"label": 7}, follow_redirects=True,
                                     headers={"Authorization": f"Bearer {create_access_token(user_id)}"})
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "label"]
    assert response.json()["detail"][0]["input"] == 7


@pytest.mark.parametrize("path,kept", [
    ("/api/v1/auth/verify?token=private", False),
    ("/api/v1/auth/oauth/google/callback?code=private", False),
    ("/api/v1/auth/login", True),
    ("/api/v1/documents?page=2", True),
])
def test_access_logs_drop_only_account_lines_with_a_query(path, kept):
    import logging

    logger = logging.getLogger("uvicorn.access")
    args = ("client", "GET", path, "1.1", 200)
    record = logger.makeRecord(logger.name, logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d', args, None)
    assert bool(logger.filter(record)) is kept


async def test_database_errors_do_not_carry_account_values():
    from sqlalchemy import text
    from sqlalchemy.exc import DBAPIError

    async with async_session() as db:
        with pytest.raises(DBAPIError) as caught:
            await db.execute(text("select 1 / 0 where :value <> ''"), {"value": "private-hash"})
    assert "private-hash" not in str(caught.value)


async def _google_sign_in(client):
    return await client.get(
        "/api/v1/auth/oauth/google/callback", params={"code": "c", "state": create_oauth_state()}, follow_redirects=False
    )


async def test_google_waits_for_a_registration_of_the_same_address_and_links_that_account(monkeypatch, cleanup):
    """The registration has inserted its row but not committed, so Google's lookup finds nothing."""
    import httpx

    from tests.accounts import wait_until_blocked

    email = f"race-{uuid.uuid4()}@example.com"
    _FakeGoogle.email = email.upper()
    async with _client() as client:
        monkeypatch.setattr(httpx, "AsyncClient", _FakeGoogle)
        async with async_session() as registering:
            user = User(email=email, hashed_password=hash_password(PASSWORD), is_verified=False)
            registering.add(user)
            await registering.flush()
            cleanup.append(user.id)
            request = asyncio.create_task(_google_sign_in(client))
            assert await wait_until_blocked(request, registering)
            await registering.commit()
        res = await request
        assert "access_token=" in res.headers["location"]
        assert (await _login(client, email)).status_code == 401
    async with async_session() as db:
        users = (await db.scalars(select(User).where(func.lower(User.email) == email))).all()
    assert [(u.id, u.is_verified, u.token_version) for u in users] == [(user.id, True, 1)]


async def test_legacy_accounts_stay_apart_in_google_two_factor_and_resend(sent, monkeypatch, cleanup):
    import httpx

    email = f"Robin-{uuid.uuid4()}@example.com"
    secrets = {email: pyotp.random_base32(), email.lower(): pyotp.random_base32()}
    users = {
        spelling: User(email=spelling, hashed_password=hash_password(PASSWORD), is_verified=True, totp_secret=secret)
        for spelling, secret in secrets.items()
    }
    async with async_session() as db:
        db.add_all(users.values())
        await db.commit()
        cleanup.extend(user.id for user in users.values())

    def owner(token):
        return jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])["sub"]

    async with _client() as client:
        for spelling, other in ((email, email.lower()), (email.lower(), email)):
            def code(name):
                return {"email": spelling, "password": PASSWORD, "code": pyotp.TOTP(secrets[name]).now()}

            res = await client.post("/api/v1/auth/login/2fa", json=code(spelling))
            assert owner(res.json()["access_token"]) == str(users[spelling].id)
            assert (await client.post("/api/v1/auth/login/2fa", json=code(other))).status_code == 401
            _FakeGoogle.email = spelling
            with monkeypatch.context() as patched:
                patched.setattr(httpx, "AsyncClient", _FakeGoogle)
                res = await _google_sign_in(client)
            token = res.headers["location"].split("access_token=")[1].split("&")[0]
            assert owner(token) == str(users[spelling].id)
        async with async_session() as db:
            await db.execute(update(User).where(User.id.in_(cleanup)).values(is_verified=False))
            await db.commit()
        for spelling in secrets:
            await client.post("/api/v1/auth/resend-verification", json={"email": spelling})
            assert sent["verification"][-1][0] == spelling


async def _delete_account(user_id):
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url=BASE) as client:
        return await client.delete("/api/v1/auth/account", headers={"Authorization": f"Bearer {create_access_token(user_id)}"})


async def test_a_refused_account_delete_leaves_the_files_alone(monkeypatch, cleanup):
    from sqlalchemy import event

    from app.dependencies import engine
    from app.services import storage_service

    user_id, _ = await _make_user(verified=True)
    cleanup.append(user_id)
    removed = []
    monkeypatch.setattr(storage_service, "delete_user_files", removed.append)

    def refuse(conn, cursor, statement, *_):
        if statement.startswith("DELETE FROM users"):
            raise RuntimeError("database unavailable")

    event.listen(engine.sync_engine, "before_cursor_execute", refuse)
    try:
        response = await _delete_account(user_id)
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", refuse)
    assert response.status_code == 500
    assert removed == []
    assert (await _user(user_id)).id == user_id


async def test_a_storage_failure_keeps_the_account(monkeypatch, cleanup):
    from app.services import storage_service

    user_id, _ = await _make_user(verified=True)
    cleanup.append(user_id)

    def fail(prefix):
        raise ConnectionError("storage unavailable")

    monkeypatch.setattr(storage_service, "delete_user_files", fail)
    assert (await _delete_account(user_id)).status_code == 500
    assert (await _user(user_id)).id == user_id


# --- Lookalike addresses ----------------------------------------------------

# (owner's spelling, lookalike): PostgreSQL's locale-aware lower() folds the first, second and fourth pairs together.
LOOKALIKES = [
    ("robin", "rob\u0130n"),  # dotted capital I
    ("mark", "mar\u212a"),  # Kelvin sign
    ("james", "jame\u017f"),  # long s
    ("\uff52obin", "\uff32obin"),  # full-width letters
    ("robin", "\uff52obin"),
    ("robin", "robi\u0307n"),  # combining dot
    ("jos\u00e9", "JOS\u00c9"),  # an accented capital is not A to Z either
]


@pytest.mark.parametrize("name,lookalike", LOOKALIKES)
async def test_a_lookalike_address_never_reaches_the_other_account(name, lookalike, sent, monkeypatch, cleanup):
    import httpx

    tag = f"{uuid.uuid4()}@example.com"
    owner = User(email=name + tag, hashed_password=hash_password(PASSWORD), is_verified=True)
    async with async_session() as db:
        db.add(owner)
        await db.commit()
    cleanup.append(owner.id)
    async with _client() as client:
        assert (await _login(client, lookalike + tag)).status_code in (401, 422)
        code = {"email": lookalike + tag, "password": PASSWORD, "code": "000000"}
        assert (await client.post("/api/v1/auth/login/2fa", json=code)).json()["detail"] != "Invalid 2FA code"
        await client.post("/api/v1/auth/forgot-password", json={"email": lookalike + tag})
        assert sent["reset"] == []

        with monkeypatch.context() as patched:
            patched.setattr(httpx, "AsyncClient", _FakeGoogle)
            _FakeGoogle.email = lookalike + tag
            res = await _google_sign_in(client)
        token = res.headers["location"].split("access_token=")[1].split("&")[0]
        other_id = uuid.UUID(jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])["sub"])
        cleanup.append(other_id)
        assert other_id != owner.id
        # Only A to Z are lowered in the stored address, so it cannot turn into the owner's.
        assert (await _user(other_id)).email != owner.email

        assert (await _login(client, name.upper() + tag if name.isascii() else name + tag)).status_code == 200


async def test_registering_a_lookalike_keeps_its_own_address(sent, cleanup):
    tag = f"{uuid.uuid4()}@example.com"
    async with _client() as client:
        res = await client.post("/api/v1/auth/register", json={"email": "Rob\u0130n" + tag, "password": PASSWORD})
    assert res.status_code == 201
    async with async_session() as db:
        user = (await db.execute(select(User).where(User.email.endswith(tag)))).scalar_one()
    cleanup.append(user.id)
    assert user.email == "rob\u0130n" + tag
    assert [to for to, _ in sent["verification"]] == [user.email]


@pytest.mark.parametrize("route,extra", [
    ("register", {"password": PASSWORD}),
    ("login", {"password": PASSWORD}),
    ("login/2fa", {"password": PASSWORD, "code": "000000"}),
    ("forgot-password", {}),
    ("resend-verification", {}),
])
async def test_a_letter_that_would_turn_into_a_plain_one_is_refused(route, extra, sent):
    """The email check rewrites a Kelvin sign as K before any lookup, so it is stopped there."""
    async with _client() as client:
        res = await client.post(f"/api/v1/auth/{route}", json={"email": f"mar\u212a{uuid.uuid4()}@example.com", **extra})
    assert res.status_code == 422
    assert res.json()["detail"][0]["loc"] == ["body", "email"]
    assert sent == {"verification": [], "reset": []}


@pytest.mark.parametrize("lock", [False, True])
async def test_the_email_lookup_can_use_its_index(lock):
    """The index only helps while its expression is exactly the one the lookup uses."""
    from sqlalchemy import event, text

    from app.dependencies import engine
    from app.routers.auth import find_user_by_email

    seen = []

    def record(conn, cursor, statement, parameters, *_):
        if "FROM users" in statement:
            seen.append((statement, parameters))

    event.listen(engine.sync_engine, "before_cursor_execute", record)
    try:
        async with async_session() as db:
            await find_user_by_email(db, "Absent@example.com", lock=lock)
            await db.execute(text("set local enable_seqscan = off"))
            [(statement, parameters)] = seen
            raw = (await (await db.connection()).get_raw_connection()).driver_connection
            plan = "\n".join(row[0] for row in await raw.fetch("EXPLAIN " + statement, *parameters))
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", record)
    assert "ix_users_email_folded" in plan


async def test_two_deletions_at_once_both_end_calmly_and_the_api_keeps_answering(monkeypatch, cleanup):
    import time

    from app.services import storage_service

    user_id, _ = await _make_user(verified=True)
    cleanup.append(user_id)
    removed = []

    def slow(prefix):
        time.sleep(0.6)
        removed.append(prefix)

    monkeypatch.setattr(storage_service, "delete_user_files", slow)
    both = asyncio.gather(_delete_account(user_id), _delete_account(user_id))
    await asyncio.sleep(0.2)
    async with _client() as client:
        assert (await client.get("/health")).status_code == 200
    assert removed == [], "the storage call held up every other request"
    assert [response.status_code for response in await both] == [204, 204]
    assert removed == [str(user_id)]


async def test_a_failed_commit_keeps_the_account_so_the_owner_can_try_again(monkeypatch, cleanup):
    """The files are gone by then. The account and its rows are not, and a second try finishes."""
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.services import storage_service

    user_id, _ = await _make_user(verified=True)
    cleanup.append(user_id)
    removed = []
    monkeypatch.setattr(storage_service, "delete_user_files", removed.append)

    async def timeout(self):
        raise TimeoutError("database timed out")

    with monkeypatch.context() as patched:
        patched.setattr(AsyncSession, "commit", timeout)
        assert (await _delete_account(user_id)).status_code == 500
    assert removed == [str(user_id)]
    assert (await _user(user_id)).id == user_id
    assert (await _delete_account(user_id)).status_code == 204


# --- Reply timing -----------------------------------------------------------


@pytest.mark.parametrize("route,extra", [("login", {}), ("login/2fa", {"code": "000000"})])
async def test_an_unknown_address_costs_the_same_password_check(route, extra, monkeypatch):
    from app.routers import auth

    checked = []

    def record(plain, hashed):
        checked.append(hashed)
        return True  # even a match must not sign anyone in

    monkeypatch.setattr(auth, "verify_password", record)
    async with _client() as client:
        res = await client.post(f"/api/v1/auth/{route}", json={"email": "absent@example.com", "password": PASSWORD, **extra})
    assert res.status_code == 401
    [hashed] = checked
    assert hashed.startswith("$2") and len(hashed) == 60


async def test_the_reset_email_is_sent_after_the_reply(monkeypatch, cleanup):
    """Sent before it, a mail server's delay would show that the account exists."""
    user_id, email = await _make_user(verified=True)
    cleanup.append(user_id)
    order = []
    monkeypatch.setattr(email_service, "send_password_reset_email", lambda *_: order.append("email"))

    async def watched(scope, receive, send):
        async def note(message):
            await send(message)
            if message["type"] == "http.response.body" and not message.get("more_body"):
                order.append("reply")

        await app(scope, receive, note)

    async with AsyncClient(transport=ASGITransport(app=watched), base_url=BASE) as client:
        res = await client.post("/api/v1/auth/forgot-password", json={"email": email})
    assert res.status_code == 200
    assert order == ["reply", "email"]
