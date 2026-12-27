"""Migration 022 gives an old document chat its document's id, and only when there is no doubt (a real database)."""
import json
import os
import subprocess
import sys
import uuid
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from app.config import settings

BACKEND = Path(__file__).resolve().parents[1]
START = datetime(2026, 11, 1, 9, 0)


def _alembic(url, *arguments):
    done = subprocess.run(
        [sys.executable, "-m", "alembic", *arguments],
        cwd=BACKEND, env={**os.environ, "DATABASE_URL": url}, capture_output=True, text=True, timeout=120,
    )
    assert done.returncode == 0, done.stderr[-2000:]


@pytest.fixture
def old_database():
    """A database of its own at revision 021, so the round trip never touches the tests' tables."""
    base = make_url(os.getenv("DATABASE_URL", settings.DATABASE_URL)).set(drivername="postgresql")
    name = f"migration_{uuid.uuid4().hex}"
    admin = create_engine(base, isolation_level="AUTOCOMMIT")
    with admin.connect() as db:
        db.execute(text(f'CREATE DATABASE "{name}"'))
    url = base.set(database=name).render_as_string(hide_password=False)
    engine = create_engine(url)
    try:
        _alembic(url, "upgrade", "021")
        yield url, engine
    finally:
        engine.dispose()
        with admin.connect() as db:
            db.execute(text(f'DROP DATABASE "{name}" WITH (FORCE)'))
        admin.dispose()


class Rows:
    def __init__(self, db):
        self.db = db

    def user(self):
        user_id = uuid.uuid4()
        self.db.execute(
            text("INSERT INTO users (id, email, hashed_password, is_verified) VALUES (:id, :email, 'x', true)"),
            {"id": user_id, "email": f"{user_id}@example.com"},
        )
        return user_id

    def document(self, user_id, title, days=0):
        document_id = uuid.uuid4()
        self.db.execute(
            text(
                "INSERT INTO documents (id, user_id, title, s3_key_original, page_count, is_favourite, created_at)"
                " VALUES (:id, :user, :title, 'x', 1, false, :at)"
            ),
            {"id": document_id, "user": user_id, "title": title, "at": START + timedelta(days=days)},
        )
        return document_id

    def chat(self, user_id, title, *replies, days=1):
        """Each reply is (action, sources); a string is stored as it is, so a broken value can be saved."""
        chat_id = uuid.uuid4()
        self.db.execute(
            text(
                "INSERT INTO conversations (id, user_id, title, is_pinned, created_at, updated_at)"
                " VALUES (:id, :user, :title, false, :at, :at)"
            ),
            {"id": chat_id, "user": user_id, "title": title, "at": START + timedelta(days=days)},
        )
        for action, sources in replies:
            self.db.execute(
                text(
                    "INSERT INTO conversation_messages (id, conversation_id, role, content, action, sources)"
                    " VALUES (:id, :chat, 'assistant', 'Reply', CAST(:action AS json), CAST(:sources AS json))"
                ),
                {"id": uuid.uuid4(), "chat": chat_id, "action": _stored(action), "sources": _stored(sources)},
            )
        return chat_id


def _stored(value):
    return value if value is None or isinstance(value, str) else json.dumps(value)


def _names(document_id):
    return {"kind": "bill_facts", "document_id": str(document_id)}, None


DECLINED = ({"kind": "declined", "document_id": None}, None)


def _seed(db):
    """Every case as name -> (chat, the document it must get, or None to stay unassigned)."""
    rows = Rows(db)
    owner, other = rows.user(), rows.user()
    bill, same_title = rows.document(owner, "Bill"), rows.document(owner, "Bill")
    gas = rows.document(owner, "Gas")
    brackets = rows.document(owner, "Water [2026]")
    renamed = rows.document(owner, "Renamed since")
    late = rows.document(owner, "Uploaded later", days=9)
    theirs = rows.document(other, "Theirs")
    rows.document(owner, "50%_off")
    source = [{"document_id": str(gas), "document_title": "Gas", "chunk_text": "x"}]
    broken = {
        "a document id that is not an id": {"kind": "answer", "document_id": "not-an-id"},
        "a document id that is a number": {"kind": "answer", "document_id": 7},
        "an action that is a list": ["answer"],
        "an action that is text": '"answer"',
        "an action with an escaped null": '{"kind": "\\u0000", "document_id": "\\u0000"}',
        "a number too long to read": '{"kind": ' + "9" * 5000 + "}",
        "an action nested too deeply": "[" * 3000 + "]" * 3000,
    }
    cases = {
        "one document named": (rows.chat(owner, "[Gas] Chat", _names(gas), DECLINED, _names(gas)), gas),
        "one named, title shared": (rows.chat(owner, "[Bill] Chat", _names(bill)), bill),
        "one named only by its sources": (rows.chat(owner, "[Gas] Chat", (None, source)), gas),
        "one named, renamed since": (rows.chat(owner, "[Before] Chat", _names(renamed)), renamed),
        "several named": (rows.chat(owner, "[Bill] Chat", _names(bill), _names(same_title)), None),
        "the reply and its sources disagree": (
            rows.chat(owner, "[Gas] Chat", ({"kind": "answer", "document_id": str(bill)}, source)), None),
        "the named document is not the one in the title": (rows.chat(owner, "[Gas] Chat", _names(bill)), None),
        "none named, one match": (rows.chat(owner, "[Gas] Chat", DECLINED), gas),
        "no replies, one match": (rows.chat(owner, "[Gas] Chat"), gas),
        "a JSON null action, one match": (rows.chat(owner, "[Gas] Chat", ("null", "null")), gas),
        "none named, brackets in the title": (rows.chat(owner, "[Water [2026]] Chat", DECLINED), brackets),
        "none named, two matches": (rows.chat(owner, "[Bill] Chat", DECLINED), None),
        "none named, no match": (rows.chat(owner, "[Missing] Chat", DECLINED), None),
        "none named, the match is newer than the chat": (rows.chat(owner, "[Uploaded later] Chat", DECLINED), None),
        "none named, a title with wildcards": (rows.chat(owner, "[50xxoff] Chat", DECLINED), None),
        "a deleted document": (rows.chat(owner, "[Gas] Chat", _names(uuid.uuid4())), None),
        "another account's document": (rows.chat(owner, "[Theirs] Chat", _names(theirs)), None),
        "another account's title": (rows.chat(owner, "[Theirs] Chat", DECLINED), None),
        "a normal chat": (rows.chat(owner, "When is my bill due?", _names(gas)), None),
        "a normal chat titled with a bracket": (rows.chat(owner, "[urgent] when is it due?", _names(gas)), None),
        "a normal chat that starts with a title": (rows.chat(owner, "[Gas] when is it due?", DECLINED), None),
    }
    for name, action in broken.items():
        cases[name] = (rows.chat(owner, "[Gas] Chat", _names(gas), (action, None)), None)
    cases["sources that are not a list"] = (rows.chat(owner, "[Gas] Chat", (None, "7")), None)
    cases["a source that is not an object"] = (rows.chat(owner, "[Gas] Chat", (None, "[7]")), None)
    assert late
    return cases


def _assigned(engine):
    with engine.connect() as db:
        return dict(db.execute(text("SELECT id, document_id FROM conversations")).tuples().all())


def _count(engine, table):
    with engine.connect() as db:
        return db.execute(text(f"SELECT count(*) FROM {table}")).scalar_one()


def test_old_chats_get_their_document_only_without_doubt_and_the_round_trip_keeps_them(old_database):
    url, engine = old_database
    with engine.begin() as db:
        cases = _seed(db)
    before = (_count(engine, "conversations"), _count(engine, "conversation_messages"))

    _alembic(url, "upgrade", "022")
    first = _assigned(engine)
    became = {name: first[chat] for name, (chat, _) in cases.items()}
    assert became == {name: expected for name, (_, expected) in cases.items()}

    _alembic(url, "downgrade", "021")
    with engine.connect() as db:
        columns = db.execute(
            text("SELECT column_name FROM information_schema.columns WHERE table_name = 'conversations'")
        ).scalars().all()
    assert "document_id" not in columns

    _alembic(url, "upgrade", "022")
    assert _assigned(engine) == first
    assert (_count(engine, "conversations"), _count(engine, "conversation_messages")) == before
