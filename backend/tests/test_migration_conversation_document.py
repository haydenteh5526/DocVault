"""Migration 023 gives an old document chat its document's id, and only when there is no doubt (a real database)."""
import importlib.util
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError

from app.config import settings

BACKEND = Path(__file__).resolve().parents[1]
# The revision before this migration, and the migration.
BEFORE, AFTER = "022", "023"
START = datetime(2026, 11, 1, 9, 0)


def _alembic(url, *arguments):
    done = subprocess.run(
        [sys.executable, "-m", "alembic", *arguments],
        cwd=BACKEND, env={**os.environ, "DATABASE_URL": url}, capture_output=True, text=True, timeout=120,
    )
    assert done.returncode == 0, done.stderr[-2000:]


@pytest.fixture
def old_database():
    """A database of its own at the revision before it, so the round trip never touches the tests' tables."""
    base = make_url(os.getenv("DATABASE_URL", settings.DATABASE_URL)).set(drivername="postgresql")
    name = f"migration_{uuid.uuid4().hex}"
    admin = create_engine(base, isolation_level="AUTOCOMMIT")
    with admin.connect() as db:
        db.execute(text(f'CREATE DATABASE "{name}"'))
    url = base.set(database=name).render_as_string(hide_password=False)
    engine = create_engine(url)
    try:
        _alembic(url, "upgrade", BEFORE)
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
            {"id": document_id, "user": user_id, "title": title, "at": _day(days)},
        )
        return document_id

    def chat(self, user_id, title, *replies, days=1, updated=None):
        """Each reply is (action, sources); a string is stored as it is, so a broken value can be saved."""
        chat_id = uuid.uuid4()
        self.db.execute(
            text(
                "INSERT INTO conversations (id, user_id, title, is_pinned, created_at, updated_at)"
                " VALUES (:id, :user, :title, false, :at, :updated)"
            ),
            {"id": chat_id, "user": user_id, "title": title, "at": _day(days), "updated": _day(updated or days)},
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


def _day(days):
    """A number of days after the start, or no date at all."""
    return None if days is None else START + timedelta(days=days)


def _stored(value):
    return value if value is None or isinstance(value, str) else json.dumps(value)


def _names(document_id):
    return {"kind": "bill_facts", "document_id": str(document_id)}, None


DECLINED = ({"kind": "declined", "document_id": None}, None)


def _seed(db):
    """Every case as name -> (chat, the document it must get, or None to stay unassigned). Each has its own account."""
    rows = Rows(db)
    cases = {}

    def case(name, title, *documents, replies=(), gets=None, days=1):
        """`documents` are (title, days) pairs. `replies` and `gets` use their numbers."""
        owner = rows.user()
        ids = [rows.document(owner, *each) for each in documents]
        saved = [reply(ids) if callable(reply) else reply for reply in replies]
        cases[name] = (rows.chat(owner, title, *saved, days=days), None if gets is None else ids[gets])

    def names(number):
        return lambda ids: _names(ids[number])

    def source(number):
        return lambda ids: (None, [{"document_id": str(ids[number]), "document_title": "x", "chunk_text": "x"}])

    gas, bill, other_bill = ("Gas", 0), ("Bill", 0), ("Bill", 0)
    theirs = rows.document(rows.user(), "Theirs")

    case("one document named", "[Gas] Chat", gas, replies=[names(0), DECLINED, names(0)], gets=0)
    case("one named, title shared", "[Bill] Chat", bill, other_bill, replies=[names(1)], gets=1)
    case("one named only by its sources", "[Gas] Chat", gas, replies=[source(0)], gets=0)
    case("one named, renamed since", "[Before] Chat", ("After", 0), replies=[names(0)], gets=0)
    case("none named, one match", "[Gas] Chat", gas, replies=[DECLINED], gets=0)
    case("no replies, one match", "[Gas] Chat", gas, gets=0)
    case("a JSON null action, one match", "[Gas] Chat", gas, replies=[("null", "null")], gets=0)
    case("none named, brackets in the title", "[Water [2026]] Chat", ("Water [2026]", 0), replies=[DECLINED], gets=0)
    case("opened at the moment the document was saved", "[Gas] Chat", ("Gas", 1), replies=[names(0)], gets=0)

    case("several named", "[Bill] Chat", bill, other_bill, replies=[names(0), names(1)])
    case("the reply and its sources disagree", "[Gas] Chat", gas, bill, replies=[names(1), source(0)])
    case("the named document is not the one in the title", "[Gas] Chat", gas, bill, replies=[names(1)])
    case("none named, two matches", "[Bill] Chat", bill, other_bill, replies=[DECLINED])
    case("none named, no match", "[Missing] Chat", gas, replies=[DECLINED])
    case("none named, a title with wildcards", "[50xxoff] Chat", ("50%_off", 0), replies=[DECLINED])
    case("a deleted document", "[Gas] Chat", gas, replies=[_names(uuid.uuid4())])
    case("another account's document", "[Theirs] Chat", gas, replies=[_names(theirs)])
    case("another account's title", "[Theirs] Chat", gas, replies=[DECLINED])
    case("a normal chat", "When is my bill due?", gas, replies=[names(0)])
    case("a normal chat titled with a bracket", "[urgent] when is it due?", gas, replies=[names(0)])
    case("a normal chat that starts with a title", "[Gas] when is it due?", gas, replies=[DECLINED])

    # A chat cannot be about a document that did not exist yet, and a missing date leaves that open.
    newer = {"none named": [DECLINED], "one named": [names(0)]}
    for how, replies in newer.items():
        case(f"{how}, the document is newer than the chat", "[Gas] Chat", ("Gas", 9), replies=replies)
        case(f"{how}, the document has no date", "[Gas] Chat", ("Gas", None), replies=replies)
        case(f"{how}, the chat has no date", "[Gas] Chat", gas, replies=replies, days=None)

    broken = {
        "a document id that is not an id": ({"kind": "answer", "document_id": "not-an-id"}, None),
        "a document id that is a number": ({"kind": "answer", "document_id": 7}, None),
        "an action that is a list": (["answer"], None),
        "an action that is text": ('"answer"', None),
        "an action with an escaped null": ('{"kind": "\\u0000", "document_id": "\\u0000"}', None),
        "a number too long to read": ('{"kind": ' + "9" * 5000 + "}", None),
        "an action nested too deeply": ("[" * 3000 + "]" * 3000, None),
        "sources that are not a list": (None, "7"),
        "a source that is not an object": (None, "[7]"),
    }
    for name, reply in broken.items():
        case(name, "[Gas] Chat", gas, replies=[names(0), reply])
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

    _alembic(url, "upgrade", AFTER)
    first = _assigned(engine)
    became = {name: first[chat] for name, (chat, _) in cases.items()}
    assert became == {name: expected for name, (_, expected) in cases.items()}

    _alembic(url, "downgrade", BEFORE)
    with engine.connect() as db:
        columns = db.execute(
            text("SELECT column_name FROM information_schema.columns WHERE table_name = 'conversations'")
        ).scalars().all()
    assert "document_id" not in columns

    _alembic(url, "upgrade", AFTER)
    assert _assigned(engine) == first
    assert (_count(engine, "conversations"), _count(engine, "conversation_messages")) == before


def test_only_the_newest_chat_of_a_document_gets_it(old_database):
    url, engine = old_database
    with engine.begin() as db:
        rows = Rows(db)
        owner = rows.user()
        gas, bill, water = (rows.document(owner, title) for title in ("Gas", "Bill", "Water"))
        before_rename = rows.chat(owner, "[Old name] Chat", _names(gas), days=1)
        after_rename = rows.chat(owner, "[Gas] Chat", _names(gas), days=2)
        # The older one was used last, so it is the one the page opened.
        used_last = rows.chat(owner, "[Bill] Chat", _names(bill), days=1, updated=5)
        started_last = rows.chat(owner, "[Bill] Chat", _names(bill), days=3)
        # The newest one could be about anything, so it does not count.
        usable = rows.chat(owner, "[Water] Chat", _names(water), days=1)
        doubtful = rows.chat(owner, "[Water] Chat", _names(water), _names(gas), days=4)
    _alembic(url, "upgrade", AFTER)
    assert _assigned(engine) == {
        before_rename: None, after_rename: gas,
        used_last: bill, started_last: None,
        usable: water, doubtful: None,
    }
    with engine.connect() as db, pytest.raises(IntegrityError):
        db.execute(text("UPDATE conversations SET document_id = :id WHERE id = :chat"), {"id": gas, "chat": doubtful})


def test_each_owners_documents_are_read_once(old_database):
    _, engine = old_database
    [path] = (BACKEND / "alembic" / "versions").glob(f"{AFTER}_*.py")
    spec = importlib.util.spec_from_file_location("migration_under_test", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    with engine.begin() as db:
        rows = Rows(db)
        expected = {}
        for owner in (rows.user(), rows.user()):
            for n in range(20):
                document = rows.document(owner, f"Bill {n}")
                expected[rows.chat(owner, f"[Bill {n}] Chat", _names(document))] = document

    reads = []
    event.listen(engine, "before_cursor_execute", lambda *args: reads.append(args[2]))
    with engine.connect() as db:
        assert migration._assignments(db) == expected
    assert len(reads) == 3, reads


def test_deleting_a_document_finds_its_chat_by_an_index(old_database):
    url, engine = old_database
    _alembic(url, "upgrade", AFTER)
    with engine.begin() as db:
        rows = Rows(db)
        owner = rows.user()
        documents = [rows.document(owner, f"Bill {n}") for n in range(300)]
        db.execute(
            text(
                "INSERT INTO conversations (id, user_id, document_id, title, is_pinned)"
                " SELECT gen_random_uuid(), :owner, (CAST(:ids AS uuid[]))[n], 'x', false"
                " FROM generate_series(1, 5000) AS n"
            ),
            {"owner": owner, "ids": [str(each) for each in documents]},
        )
        db.execute(text("ANALYZE conversations"))
        # What ON DELETE CASCADE runs.
        lookup = text("EXPLAIN DELETE FROM ONLY conversations WHERE document_id = :id")
        plan = "\n".join(db.execute(lookup, {"id": documents[0]}).scalars())
    # An index that starts with the owner would have to be read in full.
    assert "_conversations_document" in plan, plan


SELECT_CHAT = "SELECT title FROM conversations WHERE id = :chat"
TOUCH_CHAT = "UPDATE conversations SET updated_at = now() WHERE id = :chat"
TOUCH_DOCUMENT = "UPDATE documents SET updated_at = now() WHERE id = :document"
ADD_MESSAGE = (
    "INSERT INTO conversation_messages (id, conversation_id, role, content)"
    " VALUES (gen_random_uuid(), :chat, 'user', 'Sent meanwhile')"
)
# What the app does in one transaction: each reaches the migration's tables in another order.
TRANSACTIONS = {
    "a message": [SELECT_CHAT, ADD_MESSAGE, TOUCH_CHAT],
    "a message after a reminder was proposed": [ADD_MESSAGE, TOUCH_CHAT],
    "an account deletion, which starts with documents": [TOUCH_DOCUMENT, TOUCH_CHAT],
    "a rename": [SELECT_CHAT, TOUCH_CHAT],
}


def _wait_until_locking(engine):
    """Until the migration has asked for its locks, with time for it to be stopped by an open transaction."""
    # Its last statement is the lock it waits for, or the rollback between two tries.
    asked = text(
        "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()"
        " AND (query LIKE 'LOCK TABLE%' OR query LIKE 'ROLLBACK TO SAVEPOINT%')"
    )
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        with engine.connect() as db:
            if db.execute(asked).scalar_one():
                time.sleep(0.5)
                return
        time.sleep(0.05)
    raise AssertionError("The migration never asked for a lock")


@pytest.mark.parametrize("statements", TRANSACTIONS.values(), ids=TRANSACTIONS)
def test_a_transaction_already_under_way_finishes_and_so_does_the_migration(old_database, statements):
    url, engine = old_database
    with engine.begin() as db:
        rows = Rows(db)
        owner = rows.user()
        ids = {"document": (gas := rows.document(owner, "Gas")), "chat": rows.chat(owner, "[Gas] Chat", _names(gas))}
    migration = threading.Thread(target=_alembic, args=(url, "upgrade", AFTER))
    with engine.begin() as db:
        db.execute(text(statements[0]), ids)
        migration.start()
        _wait_until_locking(engine)
        assert migration.is_alive()
        for statement in statements[1:]:
            db.execute(text(statement), ids)
    migration.join(60)
    assert not migration.is_alive()
    assert _assigned(engine) == {ids["chat"]: gas}
    sent = 1 if ADD_MESSAGE in statements else 0
    assert _count(engine, "conversation_messages") == 1 + sent


def test_chats_keep_working_while_the_migration_runs(old_database):
    url, engine = old_database
    with engine.begin() as db:
        rows = Rows(db)
        owner = rows.user()
        ids = []
        for n in range(400):
            document = rows.document(owner, f"Bill {n}")
            ids.append({"document": document, "chat": rows.chat(owner, f"[Bill {n}] Chat", _names(document))})
    stop, errors, sent, slowest = threading.Event(), [], [0] * 4, [0.0] * 4

    def write(number, statements):
        for turn in range(100_000):
            if stop.is_set():
                return
            started = time.monotonic()
            try:
                with engine.begin() as db:
                    for statement in statements:
                        db.execute(text(statement), ids[(turn * 7 + number) % len(ids)])
            except Exception as error:  # noqa: BLE001 - any failure here is a failed request for someone
                errors.append(error)
                return
            sent[number] += ADD_MESSAGE in statements
            slowest[number] = max(slowest[number], time.monotonic() - started)

    writers = [threading.Thread(target=write, args=each) for each in enumerate(TRANSACTIONS.values())]
    for writer in writers:
        writer.start()
    try:
        _alembic(url, "upgrade", AFTER)
    finally:
        stop.set()
        for writer in writers:
            writer.join()
    assert errors == []
    assert _assigned(engine) == {each["chat"]: each["document"] for each in ids}
    assert _count(engine, "conversation_messages") == len(ids) + sum(sent)
    assert max(slowest) < 10
