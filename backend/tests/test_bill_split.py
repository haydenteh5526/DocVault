"""Equal split of a confirmed bill in integer cents: calculator, preview, save and reopen."""

import asyncio
import random
import uuid

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, update

from app.dependencies import async_session
from app.main import app
from app.models.base import BillRevision, BillSplit, Document
from app.services.auth_service import create_access_token
from app.services.bill_revisions import to_cents
from app.services.bill_split import split_by_days, split_equally
from tests.accounts import create_users_and_document, delete_users, wait_until_blocked


def test_the_issue_example_gives_the_remainder_to_the_first_three():
    assert split_equally(12347, 4) == [3087, 3087, 3087, 3086]


def test_exact_division_has_no_remainder():
    assert split_equally(12000, 4) == [3000, 3000, 3000, 3000]
    assert split_equally(12500, 4) == [3125] * 4


def test_two_and_five_people():
    assert split_equally(12347, 2) == [6174, 6173]
    assert split_equally(12347, 5) == [2470, 2470, 2469, 2469, 2469]


def test_totals_smaller_than_the_number_of_people():
    assert split_equally(3, 4) == [1, 1, 1, 0]
    assert split_equally(0, 4) == [0, 0, 0, 0]


def test_shares_always_sum_to_the_total():
    for total in (0, 1, 2, 99, 100, 101, 12347, 999999999):
        for count in range(2, 13):
            shares = split_equally(total, count)
            assert sum(shares) == total
            assert len(shares) == count
            assert max(shares) - min(shares) <= 1
            assert shares == sorted(shares, reverse=True)
            assert all(type(share) is int for share in shares)


@pytest.mark.parametrize(
    "total, count",
    [(12347, 0), (12347, 1), (12347, -1), (-1, 4), (123.47, 4), (12347, 4.0), ("12347", 4), (True, 4)],
)
def test_invalid_inputs_are_rejected(total, count):
    with pytest.raises(ValueError):
        split_equally(total, count)


# --- By days at home -------------------------------------------------------------------------


def test_days_example():
    assert split_by_days(12347, [31, 17, 31, 31]) == [3480, 1908, 3480, 3479]


def test_zero_days_pays_nothing():
    assert split_by_days(10000, [30, 0, 30]) == [5000, 0, 5000]


@pytest.mark.parametrize("total, count", [(12347, 4), (100, 3), (1, 2)])
def test_equal_days_match_equal_split(total, count):
    assert split_by_days(total, [31] * count) == split_equally(total, count)


def test_shares_always_add_up():
    rng = random.Random(25)
    for _ in range(500):
        total = rng.randint(1, 10_000_000)
        days = [rng.randint(0, 31) for _ in range(rng.randint(2, 12))]
        if not any(days):
            days[rng.randrange(len(days))] = rng.randint(1, 31)
        shares = split_by_days(total, days)
        assert sum(shares) == total
        assert len(shares) == len(days)
        assert all(type(share) is int and share >= 0 for share in shares)
        assert all(share == 0 for share, day in zip(shares, days) if day == 0)
        if len({day for day in days if day}) == 1:
            equal_days = [1 if day else 0 for day in days]
            assert shares == split_by_days(total, equal_days)
        if all(days):
            d = days[0]
            if all(day == d for day in days):
                assert shares == split_equally(total, len(days))


@pytest.mark.parametrize(
    "total, days",
    [
        (12347, [0, 0, 0]),
        (12347, [31, -1, 31]),
        (12347, [31]),
        (12347, [31, 17.0]),
        (12347, [31, "17"]),
        (12347, [31, True]),
        (12347.0, [31, 17]),
        (-1, [31, 17]),
    ],
)
def test_rejects_bad_days(total, days):
    with pytest.raises(ValueError):
        split_by_days(total, days)


# --- Preview, save and reopen ---------------------------------------------------------------

BASE = "http://test"
BILL = ("Electricity bill\nTotal amount due: EUR 123.47\n"
        "Billing period: 1 October 2026 to 31 October 2026\nPayment due date: 23 November 2026")
VALUES = {"amount_due": "125.00", "due_date": "2026-11-23", "billing_period_start": "2026-10-01",
          "billing_period_end": "2026-10-31", "base_revision": 0}
REQUEST = {"bill_revision": 1, "rule": "equal"}
FOUR = ("Aoife", "Ben", "Chidi", "Dara")


def _headers(user_id):
    return {"Authorization": f"Bearer {create_access_token(user_id)}"}


def _client():
    return AsyncClient(transport=ASGITransport(app=app), base_url=BASE)


def _code(response):
    return response.json()["detail"]["code"]


async def _confirm(client, document_id, owner_id, amount="123.47", base_revision=0):
    detail = (await client.get(f"/api/v1/documents/{document_id}", headers=_headers(owner_id))).json()
    response = await client.post(
        f"/api/v1/documents/{document_id}/bill-revisions",
        headers=_headers(owner_id),
        json={**VALUES, "document_id": str(document_id), "amount_due": amount, "base_revision": base_revision,
              "reviewed": detail["bill_review"]},
    )
    assert response.status_code == 201
    return response.json()


async def _housemates(client, user_id, *labels):
    ids = []
    for label in labels:
        response = await client.post("/api/v1/housemates", headers=_headers(user_id), json={"label": label})
        assert response.status_code == 201
        ids.append(response.json()["id"])
    return ids


async def _preview(client, document_id, user_id, body):
    return await client.post(
        f"/api/v1/documents/{document_id}/bill-splits/preview", headers=_headers(user_id), json=body
    )


async def _save(client, document_id, user_id, body):
    return await client.post(f"/api/v1/documents/{document_id}/bill-splits", headers=_headers(user_id), json=body)


async def _get(client, document_id, user_id):
    return await client.get(f"/api/v1/documents/{document_id}", headers=_headers(user_id))


async def _split_rows(document_id):
    async with async_session() as db:
        result = await db.execute(
            select(BillSplit).where(BillSplit.document_id == document_id).order_by(BillSplit.split_number)
        )
        return result.scalars().all()


async def _row_count(document_id):
    return len(await _split_rows(document_id))


def _full_save(ids, preview, base_split=0, bill_revision=1):
    return {"bill_revision": bill_revision, "rule": "equal", "housemate_ids": ids,
            "base_split": base_split, "reviewed": preview["shares"]}


@pytest.fixture
async def bill():
    owner_id, other_id, document_id = await create_users_and_document(raw_text=BILL)
    yield owner_id, other_id, document_id
    await delete_users(owner_id, other_id)


async def _confirmed_with_four(client, owner_id, document_id, amount="123.47"):
    await _confirm(client, document_id, owner_id, amount)
    return await _housemates(client, owner_id, *FOUR)


async def _saved_first_split(client, owner_id, document_id, ids):
    preview = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
    response = await _save(client, document_id, owner_id, _full_save(ids, preview))
    assert response.status_code == 201
    return response.json()


@pytest.mark.asyncio
async def test_the_confirmed_amount_is_previewed_without_saving(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        response = await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})
        assert response.status_code == 200
        body = response.json()
        assert [share["amount"] for share in body["shares"]] == ["30.87", "30.87", "30.87", "30.86"]
        assert [share["label"] for share in body["shares"]] == list(FOUR)
        assert [share["housemate_id"] for share in body["shares"]] == ids
        assert body["total"] == "123.47"
        assert body["remainder_cents"] == 3
        assert body["bill_revision"] == 1
        assert body["rule"] == "equal"
    assert await _row_count(document_id) == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "amount,labels,amounts,remainder",
    [
        ("120.00", FOUR, ["30.00"] * 4, 0),
        ("123.47", FOUR[:2], ["61.74", "61.73"], 1),
        ("123.47", FOUR + ("Eoin",), ["24.70", "24.70", "24.69", "24.69", "24.69"], 2),
    ],
)
async def test_exact_division_and_other_group_sizes(bill, amount, labels, amounts, remainder):
    owner_id, _, document_id = bill
    async with _client() as client:
        await _confirm(client, document_id, owner_id, amount)
        ids = await _housemates(client, owner_id, *labels)
        body = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
        assert [share["amount"] for share in body["shares"]] == amounts
        assert body["remainder_cents"] == remainder
        assert sum(to_cents(share["amount"]) for share in body["shares"]) == to_cents(amount)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "amount,amounts,remainder",
    [("0.03", ["0.01", "0.01", "0.01", "0.00"], 3), ("0.00", ["0.00"] * 4, 0)],
)
async def test_small_and_zero_totals(bill, amount, amounts, remainder):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id, amount)
        body = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
        assert [share["amount"] for share in body["shares"]] == amounts
        assert body["remainder_cents"] == remainder
        assert body["total"] == amount


@pytest.mark.asyncio
async def test_the_split_uses_the_confirmed_amount_not_the_ocr_candidate(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id, "125.00")
        body = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
        assert [share["amount"] for share in body["shares"]] == ["31.25"] * 4
        assert body["total"] == "125.00"


@pytest.mark.asyncio
async def test_the_order_sent_decides_who_gets_the_remainder(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        body = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids[::-1]})).json()
        assert [share["label"] for share in body["shares"]] == ["Dara", "Chidi", "Ben", "Aoife"]
        assert [share["amount"] for share in body["shares"]] == ["30.87", "30.87", "30.87", "30.86"]


@pytest.mark.asyncio
async def test_owner_saves_the_reviewed_split_and_reopens_it(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        preview = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
        response = await _save(client, document_id, owner_id, _full_save(ids, preview))
        assert response.status_code == 201
        body = response.json()
        assert body["split_number"] == 1
        assert body["stale"] is False
        assert body["document_id"] == str(document_id)
        assert body["shares"] == preview["shares"]
        assert body["total"] == "123.47"

        rows = await _split_rows(document_id)
        assert len(rows) == 1
        async with async_session() as db:
            revision = (
                await db.execute(select(BillRevision).where(BillRevision.document_id == document_id))
            ).scalar_one()
        assert rows[0].total_cents == 12347
        assert rows[0].rule == "equal"
        assert rows[0].bill_revision_id == revision.id
        assert [share["cents"] for share in rows[0].shares] == [3087, 3087, 3087, 3086]

        detail = (await _get(client, document_id, owner_id)).json()
        assert detail["bill_split"] == body


@pytest.mark.asyncio
async def test_a_later_split_adds_a_row_and_keeps_the_first(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        await _saved_first_split(client, owner_id, document_id, ids)
        first_shares = (await _split_rows(document_id))[0].shares

        two = ids[:2]
        preview = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": two})).json()
        response = await _save(client, document_id, owner_id, _full_save(two, preview, base_split=1))
        assert response.status_code == 201
        assert response.json()["split_number"] == 2

        rows = await _split_rows(document_id)
        assert len(rows) == 2
        assert rows[0].shares == first_shares
        assert (await _get(client, document_id, owner_id)).json()["bill_split"]["split_number"] == 2


@pytest.mark.asyncio
async def test_a_bill_without_a_confirmed_revision_cannot_be_split(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _housemates(client, owner_id, *FOUR)
        body = {**REQUEST, "housemate_ids": ids}
        preview = await _preview(client, document_id, owner_id, body)
        assert preview.status_code == 409
        assert _code(preview) == "no_confirmed_bill"
        save = await _save(client, document_id, owner_id, {**body, "base_split": 0, "reviewed": []})
        assert save.status_code == 409
        assert _code(save) == "no_confirmed_bill"
        assert await _row_count(document_id) == 0
        assert (await _get(client, document_id, owner_id)).json()["bill_split"] is None


def _bad_bodies(ids):
    base = {**REQUEST, "housemate_ids": ids}
    return {
        "empty": {**base, "housemate_ids": []},
        "one": {**base, "housemate_ids": ids[:1]},
        "repeated": {**base, "housemate_ids": [ids[0], ids[0]]},
        "thirteen": {**base, "housemate_ids": [str(uuid.uuid4()) for _ in range(13)]},
        "missing_ids": {k: v for k, v in base.items() if k != "housemate_ids"},
        "label_for_id": {**base, "housemate_ids": ["Aoife", "Ben"]},
        "missing_rule": {k: v for k, v in base.items() if k != "rule"},
        "rule": {**base, "rule": "by_usage"},
        "revision_zero": {**base, "bill_revision": 0},
        "missing_revision": {k: v for k, v in base.items() if k != "bill_revision"},
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "name",
    ["empty", "one", "repeated", "thirteen", "missing_ids", "label_for_id", "missing_rule", "rule",
     "revision_zero", "missing_revision", "no_reviewed", "negative_base"],
)
async def test_incomplete_inputs_are_rejected(bill, name):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        bodies = _bad_bodies(ids)
        good = {**REQUEST, "housemate_ids": ids}
        if name in bodies:
            body = bodies[name]
            assert (await _preview(client, document_id, owner_id, body)).status_code == 422
            save_body = {"base_split": 0, "reviewed": [], **body}
        elif name == "no_reviewed":
            save_body = {**good, "base_split": 0}
        else:
            save_body = {**good, "base_split": -1, "reviewed": []}
        assert (await _save(client, document_id, owner_id, save_body)).status_code == 422
    assert await _row_count(document_id) == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("stranger", ["random", "other_account"])
async def test_a_person_the_server_cannot_find_is_rejected(bill, stranger):
    owner_id, other_id, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        if stranger == "random":
            replacement = str(uuid.uuid4())
        else:
            replacement = (await _housemates(client, other_id, "Zed"))[0]
        body = {**REQUEST, "housemate_ids": [replacement, *ids[1:]]}
        preview = await _preview(client, document_id, owner_id, body)
        assert preview.status_code == 409
        assert _code(preview) == "unknown_housemate"
        save = await _save(client, document_id, owner_id, {**body, "base_split": 0, "reviewed": []})
        assert save.status_code == 409
        assert _code(save) == "unknown_housemate"
    assert await _row_count(document_id) == 0


@pytest.mark.asyncio
async def test_a_newer_revision_marks_the_saved_split_stale(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        saved = await _saved_first_split(client, owner_id, document_id, ids)
        await _confirm(client, document_id, owner_id, "126.50", base_revision=1)
        detail = (await _get(client, document_id, owner_id)).json()
        assert detail["confirmed_bill"]["revision_number"] == 2
        split = detail["bill_split"]
        assert split["stale"] is True
        assert split["bill_revision"] == 1
        assert split["total"] == "123.47"
        assert [share["amount"] for share in split["shares"]] == ["30.87", "30.87", "30.87", "30.86"]
        assert {**split, "stale": False} == saved
    assert await _row_count(document_id) == 1


@pytest.mark.asyncio
async def test_a_split_reviewed_against_an_older_revision_is_rejected(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        preview = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
        await _confirm(client, document_id, owner_id, "126.50", base_revision=1)
        save = await _save(client, document_id, owner_id, _full_save(ids, preview, bill_revision=1))
        assert save.status_code == 409
        assert _code(save) == "revision_changed"
        again = await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})
        assert again.status_code == 409
        assert _code(again) == "revision_changed"
    assert await _row_count(document_id) == 0


@pytest.mark.asyncio
async def test_a_stale_tab_cannot_save_over_another_split(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        preview = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
        body = _full_save(ids, preview)
        assert (await _save(client, document_id, owner_id, body)).status_code == 201
        stale = await _save(client, document_id, owner_id, body)
        assert stale.status_code == 409
        assert _code(stale) == "split_changed"
    assert await _row_count(document_id) == 1


@pytest.mark.asyncio
async def test_concurrent_saves_store_exactly_one_split(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        preview = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
        body = _full_save(ids, preview)
        responses = await asyncio.gather(
            _save(client, document_id, owner_id, body), _save(client, document_id, owner_id, body)
        )
        assert sorted(response.status_code for response in responses) == [201, 409]
        conflict = next(response for response in responses if response.status_code == 409)
        assert _code(conflict) == "split_changed"
    assert await _row_count(document_id) == 1


def _alter_amount(reviewed):
    return [{**reviewed[0], "amount": "30.88"}, *reviewed[1:]]


def _alter_label(reviewed):
    return [{**reviewed[0], "label": "Zed"}, *reviewed[1:]]


@pytest.mark.asyncio
@pytest.mark.parametrize("change", [_alter_amount, _alter_label, lambda r: r[::-1], lambda r: r[:-1]])
async def test_shares_that_differ_from_the_server_result_are_rejected(bill, change):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        preview = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
        body = {**_full_save(ids, preview), "reviewed": change(preview["shares"])}
        response = await _save(client, document_id, owner_id, body)
        assert response.status_code == 409
        assert _code(response) == "shares_changed"
    assert await _row_count(document_id) == 0


@pytest.mark.asyncio
async def test_a_split_save_waits_for_the_document_lock(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        preview = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
        async with async_session() as locker:
            await locker.execute(select(Document).where(Document.id == document_id).with_for_update(key_share=True))
            save = asyncio.create_task(_save(client, document_id, owner_id, _full_save(ids, preview)))
            try:
                assert await wait_until_blocked(save, locker)
                assert not save.done()
                await locker.commit()
            finally:
                if not save.done():
                    await locker.rollback()
                response = await save
        assert response.status_code == 201
    assert await _row_count(document_id) == 1


@pytest.mark.asyncio
async def test_a_duplicate_split_number_is_a_conflict(bill, monkeypatch):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        preview = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
        body = _full_save(ids, preview)
        assert (await _save(client, document_id, owner_id, body)).status_code == 201

        async def _stale_split_number(db, document_id):
            return 0

        monkeypatch.setattr("app.services.bill_split._current_split_number", _stale_split_number)
        response = await _save(client, document_id, owner_id, body)
        assert response.status_code == 409
        assert _code(response) == "split_changed"
    assert await _row_count(document_id) == 1


@pytest.mark.asyncio
async def test_removing_a_housemate_keeps_the_saved_split(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        saved = await _saved_first_split(client, owner_id, document_id, ids)
        removed = await client.delete(f"/api/v1/housemates/{ids[1]}", headers=_headers(owner_id))
        assert removed.status_code == 204
        split = (await _get(client, document_id, owner_id)).json()["bill_split"]
        assert split == saved
        assert split["shares"][1]["label"] == "Ben"
        assert split["shares"][1]["amount"] == "30.87"
        assert split["stale"] is False
        again = await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})
        assert again.status_code == 409
        assert _code(again) == "unknown_housemate"


@pytest.mark.asyncio
async def test_a_saved_split_reopens_while_the_document_is_reprocessed(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        saved = await _saved_first_split(client, owner_id, document_id, ids)
        confirmed = (await _get(client, document_id, owner_id)).json()["confirmed_bill"]
        async with async_session() as db:
            await db.execute(update(Document).where(Document.id == document_id).values(processing_status="processing"))
            await db.commit()
        detail = (await _get(client, document_id, owner_id)).json()
        assert detail["bill_review"] is None
        assert detail["confirmed_bill"] == confirmed
        assert detail["bill_split"] == saved


@pytest.mark.asyncio
async def test_another_account_cannot_preview_save_or_read_a_split(bill):
    owner_id, other_id, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        theirs = await _housemates(client, other_id, "Aoife", "Ben")
        body = {**REQUEST, "housemate_ids": theirs}
        assert (await _preview(client, document_id, other_id, body)).status_code == 404
        saved = await _save(client, document_id, other_id, {**body, "base_split": 0, "reviewed": []})
        assert saved.status_code == 404
        assert await _row_count(document_id) == 0

        await _saved_first_split(client, owner_id, document_id, ids)
        assert (await _get(client, document_id, other_id)).status_code == 404


@pytest.mark.asyncio
async def test_a_split_save_for_a_document_deleted_during_the_save_is_not_found(bill):
    from sqlalchemy import delete

    owner_id, _, document_id = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner_id, document_id)
        preview = (await _preview(client, document_id, owner_id, {**REQUEST, "housemate_ids": ids})).json()
        async with async_session() as locker:
            await locker.execute(select(Document).where(Document.id == document_id).with_for_update(key_share=True))
            save = asyncio.create_task(_save(client, document_id, owner_id, _full_save(ids, preview)))
            try:
                assert await wait_until_blocked(save, locker)
                await locker.execute(delete(Document).where(Document.id == document_id))
                await locker.commit()
            finally:
                if not save.done():
                    await locker.rollback()
                response = await save
        assert response.status_code == 404
        assert response.json() == {"detail": "Document not found"}
    assert await _row_count(document_id) == 0


DAYS = [31, 17, 31, 31]


@pytest.mark.asyncio
async def test_days_split_preview_and_save_as_reviewed(bill):
    owner, other, doc = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner, doc)
        body = {**REQUEST, "rule": "days_home", "housemate_ids": ids, "days_home": DAYS}
        result = await _preview(client, doc, owner, body)
        assert result.status_code == 200
        preview = result.json()
        assert preview["total"] == "123.47"
        assert preview["rule"] == "days_home"
        assert preview["period_days"] == 31
        assert preview["remainder_cents"] == 2
        assert [s["amount"] for s in preview["shares"]] == ["34.80", "19.08", "34.80", "34.79"]
        assert [s["days_home"] for s in preview["shares"]] == DAYS
        assert await _row_count(doc) == 0
        save = {**body, "base_split": 0, "reviewed": preview["shares"]}
        assert (await _preview(client, doc, other, body)).status_code == 404
        assert (await _save(client, doc, other, save)).status_code == 404
        changed = await _save(client, doc, owner, {**save, "days_home": [31, 16, 31, 31]})
        assert changed.status_code == 409 and _code(changed) == "shares_changed"
        assert await _row_count(doc) == 0
        result = await _save(client, doc, owner, save)
        assert result.status_code == 201
        saved = result.json()
        assert saved["split_number"] == 1
        assert {key: saved[key] for key in preview} == preview
        assert (await _get(client, doc, owner)).json()["bill_split"] == saved
        await _confirm(client, doc, owner, amount="135.00", base_revision=1)
        assert (await _get(client, doc, owner)).json()["bill_split"] == {**saved, "stale": True}


@pytest.mark.asyncio
async def test_a_change_of_days_alone_after_the_preview_is_a_conflict(bill):
    # Both day lists give the same amounts, so only the stored days differ from what was reviewed.
    owner, _, doc = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner, doc)
        body = {**REQUEST, "rule": "days_home", "housemate_ids": ids, "days_home": [30, 0, 30, 30]}
        preview = (await _preview(client, doc, owner, body)).json()
        assert [s["amount"] for s in preview["shares"]] == ["41.16", "0.00", "41.16", "41.15"]
        same_amounts = (await _preview(client, doc, owner, {**body, "days_home": [15, 0, 15, 15]})).json()
        assert [s["amount"] for s in same_amounts["shares"]] == [s["amount"] for s in preview["shares"]]
        save = {**body, "days_home": [15, 0, 15, 15], "base_split": 0, "reviewed": preview["shares"]}
        response = await _save(client, doc, owner, save)
        assert response.status_code == 409 and _code(response) == "shares_changed"
        assert await _row_count(doc) == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("rule,days,code", [
    ("days_home", [31, -1, 31, 31], "days_out_of_range"),
    ("days_home", [31, 32, 31, 31], "days_out_of_range"),
    ("days_home", [0, 0, 0, 0], "no_days_at_home"),
    ("days_home", [1, 2, 3], None), ("days_home", None, None), ("equal", DAYS, None),
    ("days_home", [True, 0, 0, 0], None), ("days_home", [1.5, 2, 3, 4], None),
])
async def test_invalid_days_on_preview_and_save(bill, rule, days, code):
    owner, _, doc = bill
    async with _client() as client:
        ids = await _confirmed_with_four(client, owner, doc)
        body = {**REQUEST, "rule": rule, "housemate_ids": ids, "days_home": days}
        for response in (await _preview(client, doc, owner, body),
                         await _save(client, doc, owner, {**body, "base_split": 0, "reviewed": []})):
            assert response.status_code == 422
            if code:
                assert response.json()["detail"] == {
                    "code": code,
                    "message": ("At least one person must have been at home." if code == "no_days_at_home"
                                else "Enter days at home from 0 to 31 for this billing period."),
                }
        assert await _row_count(doc) == 0


@pytest.mark.asyncio
async def test_days_in_a_confirmed_february_period_and_legacy_equal_shares(bill):
    owner, _, doc = bill
    async with _client() as client:
        detail = (await _get(client, doc, owner)).json()
        response = await client.post(f"/api/v1/documents/{doc}/bill-revisions", headers=_headers(owner), json={
            **VALUES, "document_id": str(doc), "billing_period_start": "2026-02-01", "billing_period_end": "2026-02-28",
            "reviewed": detail["bill_review"],
        })
        assert response.status_code == 201
        ids = await _housemates(client, owner, *FOUR)
        preview = await _preview(client, doc, owner, {**REQUEST, "housemate_ids": ids,
                                 "rule": "days_home", "days_home": [28] * 4})
        assert preview.status_code == 200 and preview.json()["period_days"] == 28
        equal = await _saved_first_split(client, owner, doc, ids)
        async with async_session() as db:
            old = [{"housemate_id": s["housemate_id"], "label": s["label"], "cents": to_cents(s["amount"])}
                   for s in equal["shares"]]
            await db.execute(update(BillSplit).where(BillSplit.document_id == doc).values(shares=old))
            await db.commit()
        reopened = (await _get(client, doc, owner)).json()["bill_split"]
        assert reopened["period_days"] == 28
        assert all(s["days_home"] is None for s in reopened["shares"])
