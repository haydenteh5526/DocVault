import random
import re

import pytest

from app.services.bill_review import extract_bill_review
from tests.fixtures import household_texts


@pytest.mark.parametrize("text, amount, due, due_line", [
    (household_texts.BROADBAND_BILL_LIVE, "45.00", "2026-11-20", "Payment due date: 20 November 2026"),
    (household_texts.BROADBAND_BILL, "45.00", "2026-11-20", "Payment due date: 20 November 2026"),
    (household_texts.WATER_BILL, "61.30", "2026-11-14", "Payment due date: 14 November 2026"),
])
def test_any_utility_bill_gets_a_review_with_its_source_lines(text, amount, due, due_line):
    review = extract_bill_review(text)
    assert review.amount_due.value == amount
    assert review.due_date.value == due
    assert [source.text for source in review.due_date.sources] == [due_line]
    [amount_source] = review.amount_due.sources
    assert amount_source.text == f"Total amount due: EUR {amount}"
    assert text.splitlines()[amount_source.line - 1] == amount_source.text


def test_the_october_electricity_bill_is_unchanged():
    review = extract_bill_review(household_texts.OCTOBER_BILL)
    assert review.model_dump() == {
        "amount_due": {"value": "123.47", "sources": [{"line": 7, "text": "Total amount due: EUR 123.47"}]},
        "due_date": {"value": "2026-11-23", "sources": [{"line": 8, "text": "Payment due date: 23 November 2026"}]},
        "billing_period": {
            "value": "2026-10-01/2026-10-31",
            "sources": [{"line": 4, "text": "Billing period: 1 October 2026 to 31 October 2026"}],
        },
    }


def test_a_statement_with_only_a_billing_period_line_gets_a_review():
    review = extract_bill_review("Gas statement\nBilling period: 1 October 2026 to 31 October 2026")
    assert review.billing_period.value == "2026-10-01/2026-10-31"
    assert review.amount_due.value is None and review.due_date.value is None


@pytest.mark.parametrize("text", [
    household_texts.KETTLE_RECEIPT, household_texts.CAR_INSURANCE, household_texts.TENANCY,
])
def test_receipts_policies_and_tenancies_are_not_bills(text):
    assert extract_bill_review(text) is None


def test_review_uses_labelled_fields_and_preserves_their_source_lines():
    text = ("Electricity invoice\nIssued: 2 November 2026\nSubtotal: EUR 102.00\n\n"
            "  Total amount due: €1,234.05\nPayment due date: 23 November 2026")
    review = extract_bill_review(text)
    assert review.amount_due.value == "1234.05"
    assert review.due_date.value == "2026-11-23"
    for field, line in [(review.amount_due, 5), (review.due_date, 6)]:
        [source] = field.sources
        assert source.line == line
        assert source.text == text.splitlines()[line - 1]


@pytest.mark.parametrize("entry", ["Due date: 04/05/2026", "Due date: 31 February 2026",
                                    "Due date: 2026-11-23\nPay by: 2026-11-24"])
def test_unclear_dates_retain_evidence_without_guessing(entry):
    review = extract_bill_review("Electricity bill\n" + entry)
    assert review.due_date.value is None
    assert [line.text for line in review.due_date.sources] == entry.splitlines()
    assert review.amount_due.value is None and not review.amount_due.sources


@pytest.mark.parametrize("line", [
    "Pay by direct debit, online or at any post office.", "Pay by card online",
    "Pay by phone on 1800 123 456", "Pay by post", "Payment by direct debit",
    "Pay by: bank transfer", "Pay by direct debit", "Payment due by direct debit",
    "Pay by 24 hour phone line", "Pay by Visa", "Pay by Mastercard",
    "Pay by phone and we will take your details", "Pay by phone on 01 234 5678",
    "Pay by phone on 1890 123 456", "Pay by phone 1850 123 456", "Pay by phone on 0818 123 456",
    "Pay by phone on (01) 234 5678", "Pay by phone on 087 123 4567", "Pay by phone on 020 7946 0123",
    "Pay by phone on 0800 123 4567", "Pay by phone on 01632 960123", "Pay by phone on 07700 900123",
    "Pay by phone, please call 1800 123 456.", "Pay by Visa/Mastercard or cash",
])
def test_payment_methods_are_not_due_date_sources(line):
    due = "Payment due date: 8 January 2027"
    assert extract_bill_review(f"Bill\n{line}") is None
    field = extract_bill_review(f"Bill\n{due}\n{line}").due_date
    assert field.value == "2027-01-08"
    assert [(s.line, s.text) for s in field.sources] == [(2, due)]


@pytest.mark.parametrize("line, expected", [
    ("Pay by 8 January 2027", "2027-01-08"),
    ("Payment by 8 January 2027", "2027-01-08"),
    ("Pay by: 08/01/2027", None),
    ("Pay by: O8/O1/2O27", None),
    ("Pay by January 8, 2027", None),
    ("Pay by Friday 8 January 2027", None),
    ("Payment by 31 February 2027", None),
    ("Pay by 9 January 2027", None),
    ("Due date: illegible", None),
    ("Pay by: 2027-01-08", "2027-01-08"),
    ("Pay by: 18/01/2027", None),
    ("Pay by 31 February 2027", None),
    ("Pay by date: 9 January 2027", None),
    ("Pay by direct debit on 9 January 2027", None),
    ("Pay by direct debit on 8 January 2027", "2027-01-08"),
    ("Pay by the 9th January 2027", None),
    ("Pay by l9 January 2027", None),
    ("Pay by - 9 January 2027", None),
    ("Pay by Thurs 9 January 2027", None),
    ("Pay by illegible", None),
    ("Pay by\n9 January 2027", None),
    ("Pay by card before 9 January 2027", None),
    ("Pay by phone on 1800 123 456 before Friday", None),
    ("Pay by card before 9–1–27", None),
    ("Pay by card before 09 01 27", None),
    ("Pay by card before 9,1,27", None),
    ("Pay by card before 9 Febuary", None),
    ("Pay by card before 9 Decernber", None),
    ("Pay by card before 9 J4nuary", None),
    ("Pay by cheque within 14 days", None),
    ("Pay by card before illegible", None),
    ("Pay by direct debit on\n9 January 2027", None),
    ("Pay by direct debit on the\n9th January 2027", None),
    ("Pay by direct debit at the\n9 January 2027", None),
    ("Pay by direct debit on your\n9 January 2027", None),
    ("Pay by card,\n9 January 2027", None),
    ("Pay by card(\n9 January 2027", None),
    ("Pay by card/\n9 January 2027", None),
    ("Pay by card)\n9 January 2027", None),
    ("Pay by card,, online", None),
    ("Pay by 8 January 2027.", "2027-01-08"),
    ("Pay by card on 8 January 2027.", "2027-01-08"),
    ("Pay by card on the 8 January 2027", "2027-01-08"),
    ("Pay by card on the 9 January 2027.", None),
    ("Pay by card on the 08/01/2027.", None),
    ("Pay by card on 8 January 2027..", None),
    ("Pay by direct debit and you may save money", None),
    ("Pay by:", None),
    ("Pay by:: bank transfer", None),
    ("Pay by phone on 01 234 567", None),
    ("Pay by phone on 1890 123 456 before 9,1,27", None),
    ("Pay by phone on", None),
    ("Pay by card at", None),
    ("Pay by card 01 234 5678", None),
    ("Pay by card and", None),
    ("Pay by card until", None),
    ("Pay by card from", None),
    ("Pay by card by end", None),
    ("Pay by by card", None),
    ("Pay by card before", None),
])
def test_deadlines_keep_both_sources_and_only_agreeing_dates_fill_the_field(line, expected):
    due = "Payment due date: 8 January 2027"
    field = extract_bill_review(f"Bill\n{due}\n{line}").due_date
    assert field.value == expected
    assert [s.text for s in field.sources] == [due, line.splitlines()[0]]


@pytest.mark.parametrize("line", [
    "Total due by direct debit", "Balance due on your next bill", "Total due by card",
    "Billing period changes will appear on your next bill.", "Amount due by card I accept",
])
def test_explanations_do_not_hide_the_amount_or_period(line):
    bill = "Bill\nAmount due: EUR 50.00\nBilling period: 2026-12-01 to 2026-12-31"
    assert extract_bill_review(f"{bill}\n{line}") == extract_bill_review(bill)
    assert extract_bill_review(f"Bill\n{line}") is None


@pytest.mark.parametrize("line", [
    "Amount due: illegible", "Total due by direct debit: EUR 10.00", "Total due by direct debit EUR lOO",
    "Balance due by direct debit EUR SO.OO", "Total due by direct debit EUR sixty",
    "Total due by direct debit sixty", "Total due by direct debit illegible",
    "Total due by direct debit ####", "Total due by direct debit so.oo", "Total due by direct debit loo",
    "Total due by direct debit:\nEUR 60.00", "Total due by direct debit:", "Amount due by card I",
    "Total due by direct debit......\nEUR 60.00",
])
def test_possible_amounts_after_a_method_are_kept(line):
    amount = "Amount due: EUR 50.00"
    field = extract_bill_review(f"Bill\n{amount}\n{line}").amount_due
    assert field.value is None
    assert [s.text for s in field.sources] == [amount, line.splitlines()[0]]


@pytest.mark.parametrize("line", [
    "Supply period: illegible", "Billing period changes from 1 January 2027",
    "Billing period changes 01–01–27 to 31–01–27", "Billing period changes 1 2 27 to 1 3 27",
    "Billing period changes illegible",
])
def test_possible_periods_are_kept(line):
    period = "Billing period: 2026-12-01 to 2026-12-31"
    field = extract_bill_review(f"Bill\n{period}\n{line}").billing_period
    assert field.value is None
    assert [s.text for s in field.sources] == [period, line]


_BILL_FIELDS = pytest.mark.parametrize("field, labels, clear", [
    ("due_date", ["Due date", "Payment due date", "Pay by", "Payment by", "Payment due by"],
     "Payment due date: 8 January 2027"),
    ("amount_due", ["Amount due", "Total amount due", "Amount payable", "Total amount payable", "Total due", "Balance due"],
     "Amount due: EUR 50.00"),
    ("billing_period", ["Billing period", "Statement period", "Supply period"],
     "Billing period: 2026-12-01 to 2026-12-31"),
])


def _finished_explanations(field, label):
    methods = [
        "direct debit", "standing order", "card", "debit card", "credit card", "debit or credit card", "phone",
        "post", "bank transfer", "cheque", "cash", "online", "app", "at any post office", "24 hour phone line",
        "Visa", "Mastercard", "Visa/Mastercard or cash", "direct debit, online or at any post office.",
        "card online", "card and cheque", "cash at your bank branch", "card (securely)", "card I accept",
        "phone and we will take your details", "phone on 01 234 5678", "phone on 1890 123 456",
        "phone on 1800 123 456", "phone 1850 123 456", "phone on 0818 123 456", "phone on 087 123 4567",
        "phone on (01) 234 5678", "phone on 020 7946 0123", "phone on 0800 123 4567",
        "phone on 01632 960123", "phone on 07700 900123", "phone, please call 1800 123 456.",
        "phone, please call us on 1890 123 456", "phone on 0161 496 0123", "phone on 0800 123 456",
        "card on our website", "card using our app", "card over the phone", "cash in person",
        "bank transfer, please quote your account number", "phone at 0345 123 4567",
        "card at the bank", "card on your account", "card at a shop", "card with your phone",
        "card at any post office", "card (online)", "card (online).", "card or cash",
        "Visa/Mastercard", "direct debit, online", "direct debit, online or at any post office",
        "cash at your bank", "phone, please call us", "phone, please call 1800 123 456",
        "phone.", "phone. Please call us", "phone. Please call us on 01 234 5678",
        "phone. Please call us on 01 234 5678.",
    ]
    prefix = "" if label.endswith("by") else "by "
    explanations = [prefix + method for method in methods] + ["on your next bill"]
    if field == "billing_period":
        explanations.extend(["changes", "changes will appear on your next bill", "changes will appear on your next bill."])
    return explanations


@_BILL_FIELDS
def test_only_complete_harmless_explanations_can_be_ignored(field, labels, clear):
    seed = 20261228
    print(f"{field} seed={seed}")
    rng = random.Random(seed)
    unknown = [
        "zebra", "xqj", "0", "7", "#", "€", "£", "?", "::", "9–1–27", "09 01 27", "9,1,27", "9 Febuary",
        "9 Decernber", "9 J4nuary", "within 14 days", "illegible", "sixty", "####", "so.oo", "loo", "EUR lOO",
        "EUR SO.OO", "01–01–27 to 31–01–27", "1 2 27 to 1 3 27", "may", "Friday", "end", "before", "until",
        "by", "from", "days", "tomorrow", "9th", "2O27", "IS/OI", "GBP", "lOO", "8 January 2027",
    ]
    original = extract_bill_review(f"Bill\n{clear}")
    plain = inserted = 0
    for label in labels:
        for explanation in _finished_explanations(field, label):
            line = f"{label} {explanation}"
            assert extract_bill_review(f"Bill\n{clear}\n{line}") == original, line
            plain += 1
            # Include both ends and the gaps inside words and phone numbers.
            for i in range(len(explanation) + 1):
                extra = rng.choice(unknown)
                candidate = f"{label} {explanation[:i]} {extra} {explanation[i:]}".rstrip()
                result = getattr(extract_bill_review(f"Bill\n{clear}\n{candidate}"), field)
                assert [s.text for s in result.sources] == [clear, candidate], candidate
                assert result.value is None, candidate
                inserted += 1
    print(f"{field} plain={plain} inserted={inserted}")


@_BILL_FIELDS
def test_cut_off_explanations_keep_the_field_uncertain(field, labels, clear):
    continuation = {
        "due_date": "9th January 2027",
        "amount_due": "EUR 60.00",
        "billing_period": "2027-01-01 to 2027-01-31",
    }[field]
    original = getattr(extract_bill_review(f"Bill\n{clear}"), field)
    cuts = 0
    for label in labels:
        finished = _finished_explanations(field, label)
        for explanation in finished:
            for token in re.finditer(r"\w+|[^\w\s]", explanation):
                prefix = explanation[:token.end()]
                line = f"{label} {prefix}"
                result = getattr(extract_bill_review(f"Bill\n{clear}\n{line}\n{continuation}"), field)
                if prefix in finished:
                    assert result == original, line
                else:
                    assert result.value is None, line
                    assert [s.text for s in result.sources] == [clear, line], line
                cuts += 1
    print(f"{field} cuts={cuts}")


def test_pay_online_is_not_a_label():
    assert extract_bill_review("Bill\nPay online by 9/1/27") is None


@pytest.mark.parametrize("entry", ["Amount due: $12.00", "Amount due: -12.00 EUR",
                                    "Amount due: EUR 12.00\nBalance due: EUR 10.00"])
def test_unsupported_or_conflicting_amounts_remain_unresolved(entry):
    review = extract_bill_review("Electricity bill\n" + entry)
    assert review.amount_due.value is None
    assert review.amount_due.sources


def test_unrelated_documents_do_not_show_bill_fields():
    assert extract_bill_review("User manual\nWarranty due date: 23 November 2026") is None


def test_billing_period_uses_both_dates_from_the_same_labelled_line():
    line = "Billing period: 1 October 2026 to 31 October 2026"
    review = extract_bill_review(f"Electricity bill\nIssued 2 November 2026\n{line}")
    assert review.billing_period.value == "2026-10-01/2026-10-31"
    [source] = review.billing_period.sources
    assert (source.line, source.text) == (3, line)


@pytest.mark.parametrize("period", [
    "31 October 2026 to 1 October 2026",
    "1 to 31 October 2026",
    "01/02/2026 – 28/02/2026",
    "1 October 2026 to 31 October 2026\nSupply period: 2026-11-01 – 2026-11-30",
])
def test_invalid_or_conflicting_periods_require_review(period):
    field = extract_bill_review(f"Electricity bill\nBilling period: {period}").billing_period
    assert field.value is None
    assert field.sources


@pytest.mark.parametrize("year, is_read", [
    ("0001", False), ("0027", False), ("1999", False), ("2000", True), ("2099", True), ("2100", False), ("10000", False),
])
def test_a_date_outside_2000_to_2099_counts_as_unread(year, is_read):
    review = extract_bill_review(
        f"Electricity bill\nDue date: 10 January {year}\nBilling period: {year}-01-01 to {year}-01-31"
    )
    assert (review.due_date.value, review.billing_period.value) == (
        (f"{year}-01-10", f"{year}-01-01/{year}-01-31") if is_read else (None, None)
    )
    assert review.due_date.sources and review.billing_period.sources
