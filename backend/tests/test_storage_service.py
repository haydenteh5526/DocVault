import re
from urllib.parse import parse_qs, unquote, urlsplit

import pytest

from app.services import storage_service


def test_get_s3_client_uses_local_endpoint_configuration(monkeypatch):
    captured = {}
    client = object()

    def fake_client(service_name, **kwargs):
        captured["service_name"] = service_name
        captured.update(kwargs)
        return client

    monkeypatch.setattr(storage_service.boto3, "client", fake_client)
    monkeypatch.setattr(storage_service.settings, "S3_ENDPOINT", "http://storage:9000")
    monkeypatch.setattr(storage_service.settings, "S3_ACCESS_KEY", "access")
    monkeypatch.setattr(storage_service.settings, "S3_SECRET_KEY", "secret")

    assert storage_service.get_s3_client() is client
    assert captured == {
        "service_name": "s3",
        "endpoint_url": "http://storage:9000",
        "aws_access_key_id": "access",
        "aws_secret_access_key": "secret",
        "config": captured["config"],
        "region_name": "us-east-1",
    }
    assert captured["config"].signature_version == "s3v4"


def test_get_s3_client_defers_credentials_to_aws(monkeypatch):
    captured = {}

    def fake_client(service_name, **kwargs):
        captured["service_name"] = service_name
        captured.update(kwargs)
        return object()

    monkeypatch.setattr(storage_service.boto3, "client", fake_client)
    monkeypatch.setattr(storage_service.settings, "S3_ENDPOINT", "")
    monkeypatch.setattr(storage_service.settings, "S3_ACCESS_KEY", "")
    monkeypatch.setattr(storage_service.settings, "S3_SECRET_KEY", "")
    monkeypatch.setattr(storage_service.settings, "AWS_REGION", "eu-west-1")

    storage_service.get_s3_client()

    assert captured["endpoint_url"] is None
    assert captured["aws_access_key_id"] is None
    assert captured["aws_secret_access_key"] is None
    assert captured["region_name"] == "eu-west-1"


@pytest.mark.parametrize(
    ("filename", "expected_suffix"),
    [("receipt.PDF", ".PDF"), ("scan", ".bin")],
)
def test_upload_file_uses_user_prefix_and_detected_extension(monkeypatch, filename, expected_suffix):
    calls = []

    class UploadS3:
        def put_object(self, **kwargs):
            calls.append(kwargs)

    monkeypatch.setattr(storage_service, "get_s3_client", lambda: UploadS3())
    monkeypatch.setattr(storage_service.uuid, "uuid4", lambda: "generated-id")

    key = storage_service.upload_file(b"contents", "user-123", filename, "application/pdf")

    assert key == f"users/user-123/generated-id{expected_suffix}"
    assert calls == [{
        "Bucket": "documents",
        "Key": key,
        "Body": b"contents",
        "ContentType": "application/pdf",
    }]


def test_get_presigned_url_uses_public_endpoint(monkeypatch):
    captured = {}

    class PresigningS3:
        def generate_presigned_url(self, operation, **kwargs):
            captured["operation"] = operation
            captured.update(kwargs)
            return "http://public.test/signed"

    def fake_client(endpoint=None):
        captured["endpoint"] = endpoint
        return PresigningS3()

    monkeypatch.setattr(storage_service, "get_s3_client", fake_client)
    monkeypatch.setattr(storage_service.settings, "S3_PUBLIC_ENDPOINT", "http://public.test")

    url = storage_service.get_presigned_url("users/u/receipt.pdf", expires_in=120)

    assert url == "http://public.test/signed"
    assert captured == {
        "endpoint": "http://public.test",
        "operation": "get_object",
        "Params": {"Bucket": "documents", "Key": "users/u/receipt.pdf"},
        "ExpiresIn": 120,
    }


def test_delete_file_deletes_requested_key(monkeypatch):
    calls = []

    class DeleteS3:
        def delete_object(self, **kwargs):
            calls.append(kwargs)

    monkeypatch.setattr(storage_service, "get_s3_client", lambda **_: DeleteS3())

    storage_service.delete_file("users/u/receipt.pdf")

    assert calls == [{"Bucket": "documents", "Key": "users/u/receipt.pdf"}]


class _Paginator:
    def paginate(self, **kwargs):
        assert kwargs == {"Bucket": "documents", "Prefix": "users/user-123/"}
        return [
            {"Contents": [{"Key": "users/user-123/a.pdf"}, {"Key": "users/user-123/b.png"}]},
            {},
        ]


class _S3:
    def __init__(self):
        self.deleted = []

    def get_paginator(self, operation):
        assert operation == "list_objects_v2"
        return _Paginator()

    def delete_objects(self, **kwargs):
        self.deleted.append(kwargs)
        return {}


def test_delete_user_files_removes_entire_prefix(monkeypatch):
    s3 = _S3()
    monkeypatch.setattr(storage_service, "get_s3_client", lambda **config: s3)

    deleted = storage_service.delete_user_files("user-123")

    assert deleted == 2
    assert s3.deleted == [{
        "Bucket": "documents",
        "Delete": {
            "Objects": [
                {"Key": "users/user-123/a.pdf"},
                {"Key": "users/user-123/b.png"},
            ],
            "Quiet": True,
        },
    }]


def test_delete_user_files_fails_when_storage_keeps_a_file(monkeypatch):
    """S3 reports a file it could not remove inside a successful reply."""
    s3 = _S3()
    s3.delete_objects = lambda **kwargs: {"Errors": [{"Key": "users/user-123/a.pdf", "Code": "AccessDenied"}]}
    monkeypatch.setattr(storage_service, "get_s3_client", lambda **config: s3)
    with pytest.raises(RuntimeError, match="1 file"):
        storage_service.delete_user_files("user-123")


def test_delete_user_files_handles_empty_prefix(monkeypatch):
    class EmptyPaginator:
        def paginate(self, **kwargs):
            return [{}]

    class EmptyS3:
        def get_paginator(self, operation):
            return EmptyPaginator()

        def delete_objects(self, **kwargs):
            raise AssertionError("delete_objects should not be called")

    monkeypatch.setattr(storage_service, "get_s3_client", lambda **config: EmptyS3())
    assert storage_service.delete_user_files("nobody") == 0


@pytest.mark.parametrize(
    ("response", "expected_type"),
    [
        ({"Body": None, "ContentType": "image/png"}, "image/png"),
        ({"Body": None}, "application/octet-stream"),
    ],
)
def test_download_file_returns_bytes_and_content_type(monkeypatch, response, expected_type):
    class Body:
        def read(self):
            return b"downloaded"

    class DownloadS3:
        def get_object(self, **kwargs):
            assert kwargs == {"Bucket": "documents", "Key": "users/u/file"}
            return {**response, "Body": Body()}

    monkeypatch.setattr(storage_service, "get_s3_client", lambda: DownloadS3())

    assert storage_service.download_file("users/u/file") == (b"downloaded", expected_type)


def test_ensure_bucket_exists_leaves_existing_bucket_unchanged(monkeypatch):
    calls = []

    class ExistingS3:
        def head_bucket(self, **kwargs):
            calls.append(("head", kwargs))

        def create_bucket(self, **kwargs):
            calls.append(("create", kwargs))

    monkeypatch.setattr(storage_service, "get_s3_client", lambda: ExistingS3())

    storage_service.ensure_bucket_exists()

    assert calls == [("head", {"Bucket": "documents"})]


def test_ensure_bucket_exists_creates_missing_bucket(monkeypatch):
    calls = []

    class ClientError(Exception):
        pass

    class Exceptions:
        pass

    Exceptions.ClientError = ClientError

    class MissingS3:
        exceptions = Exceptions

        def head_bucket(self, **kwargs):
            calls.append(("head", kwargs))
            raise ClientError

        def create_bucket(self, **kwargs):
            calls.append(("create", kwargs))

    monkeypatch.setattr(storage_service, "get_s3_client", lambda: MissingS3())

    storage_service.ensure_bucket_exists()

    assert calls == [
        ("head", {"Bucket": "documents"}),
        ("create", {"Bucket": "documents"}),
    ]


@pytest.mark.parametrize(
    ("title", "key", "expected"),
    [
        ("October electricity bill", "users/u/a.pdf", "October electricity bill.pdf"),
        ("scan_001.PDF", "users/u/a.PDF", "scan_001.pdf"),
        # The name follows the stored file, not a leftover extension in the title.
        ("photo.png", "users/u/a.jpg", "photo.jpg"),
        ("Version 2.1", "users/u/a.pdf", "Version 2.1.pdf"),
        # An older upload can be stored under an extension that says nothing.
        ("Lease", "users/u/a.bin", "Lease"),
        ("Lease.pdf", "users/u/a.bin", "Lease.pdf"),
        ('The "big" bill', "users/u/a.pdf", "The -big- bill.pdf"),
        ("AC/DC \\ July: a|b?*<>", "users/u/a.pdf", "AC-DC - July- a-b----.pdf"),
        ("../../etc/passwd", "users/u/a.pdf", "-..-etc-passwd.pdf"),
        ("Bill\r\nSet-Cookie: x=1", "users/u/a.pdf", "Bill Set-Cookie- x=1.pdf"),
        ("invoice\u202egpj.exe", "users/u/a.pdf", "invoicegpj.exe.pdf"),
        ("Gas \U0001f525 bill €80", "users/u/a.webp", "Gas \U0001f525 bill €80.webp"),
        ("...", "users/u/a.pdf", "document.pdf"),
        ("  ", "users/u/a.pdf", "document.pdf"),
    ],
)
def test_a_download_is_named_after_the_title(title, key, expected):
    assert storage_service.download_name(title, key) == expected


@pytest.mark.parametrize("character", ["a", "é", "\U0001f525"])
def test_the_longest_title_still_fits_a_file_name(character):
    name = storage_service.download_name(character * 255, "users/u/a.pdf")

    assert name.endswith(character + ".pdf")
    assert len(name.encode()) <= 255


@pytest.mark.parametrize("title", ['A "quoted"; filename=x.exe', "Bill\r\nX-Evil: 1", "Gas \U0001f525 50% off", "a" * 255])
def test_a_title_cannot_break_the_download_header(monkeypatch, title):
    monkeypatch.setattr(storage_service.settings, "S3_PUBLIC_ENDPOINT", "http://public.test")
    monkeypatch.setattr(storage_service.settings, "S3_ACCESS_KEY", "access")
    monkeypatch.setattr(storage_service.settings, "S3_SECRET_KEY", "secret")

    name = storage_service.download_name(title, "users/u/a.pdf")
    url = storage_service.get_presigned_url("users/u/a.pdf", download_as=name)

    [header] = parse_qs(urlsplit(url).query)["response-content-disposition"]
    assert header.isascii() and header.isprintable()
    [encoded] = re.fullmatch(r"attachment; filename=\"[^\"]+\.pdf\"; filename\*=UTF-8''([^\s;]+)", header).groups()
    assert unquote(encoded) == name


def test_a_link_to_look_at_does_not_ask_for_a_download(monkeypatch):
    monkeypatch.setattr(storage_service.settings, "S3_PUBLIC_ENDPOINT", "http://public.test")
    monkeypatch.setattr(storage_service.settings, "S3_ACCESS_KEY", "access")
    monkeypatch.setattr(storage_service.settings, "S3_SECRET_KEY", "secret")

    assert "response-content-disposition" not in storage_service.get_presigned_url("users/u/a.pdf")


@pytest.mark.parametrize("code", ["NoSuchKey", "404"])
def test_removing_an_object_that_is_already_gone_is_not_an_error(monkeypatch, code):
    from botocore.exceptions import ClientError

    class S3:
        def delete_object(self, **kwargs):
            raise ClientError({"Error": {"Code": code}}, "DeleteObject")

    monkeypatch.setattr(storage_service, "get_s3_client", lambda **_: S3())
    storage_service.delete_file("users/u/gone.pdf")


def test_any_other_storage_error_is_raised(monkeypatch):
    from botocore.exceptions import ClientError

    class S3:
        def delete_object(self, **kwargs):
            raise ClientError({"Error": {"Code": "AccessDenied"}}, "DeleteObject")

    monkeypatch.setattr(storage_service, "get_s3_client", lambda **_: S3())
    with pytest.raises(ClientError):
        storage_service.delete_file("users/u/file.pdf")


def test_removing_a_file_gives_up_quickly_when_storage_does_not_answer(monkeypatch):
    """The owner is waiting for the answer, once for every document they chose."""
    configs = []

    class S3:
        def delete_object(self, **kwargs):
            pass

    monkeypatch.setattr(storage_service.boto3, "client", lambda name, **kwargs: configs.append(kwargs["config"]) or S3())
    storage_service.delete_file("users/u/file.pdf")
    storage_service.get_s3_client()
    quick, usual = configs
    assert (quick.connect_timeout, quick.read_timeout, quick.retries["total_max_attempts"]) == (3, 10, 2)
    assert quick.signature_version == usual.signature_version == "s3v4"
    assert usual.connect_timeout == 60


def test_only_account_deletion_uses_short_storage_timeouts(monkeypatch):
    configs = []

    def client(service, config, **kwargs):
        configs.append(config)
        return _S3()

    monkeypatch.setattr(storage_service.boto3, "client", client)
    storage_service.get_s3_client()
    storage_service.delete_user_files("user-123")
    usual, deletion = configs
    assert (usual.connect_timeout, usual.read_timeout) == (60, 60)
    assert deletion.connect_timeout <= 5 and deletion.read_timeout <= 10
    assert deletion.retries == {"total_max_attempts": 2}
    assert deletion.signature_version == usual.signature_version == "s3v4"


def _paged_s3(*pages, fail_after=None):
    class Paginator:
        def paginate(self, **kwargs):
            for number, count in enumerate(pages):
                if number == fail_after:
                    raise ConnectionError("listing failed")
                yield {"Contents": [{"Key": f"users/u/{number}-{i}"} for i in range(count)]}

    s3 = _S3()
    s3.get_paginator = lambda operation: Paginator()
    return s3


def test_delete_user_files_sends_at_most_a_thousand_keys_at_a_time(monkeypatch):
    s3 = _paged_s3(1500, 1000)
    monkeypatch.setattr(storage_service, "get_s3_client", lambda **config: s3)
    assert storage_service.delete_user_files("u") == 2500
    batches = [[item["Key"] for item in call["Delete"]["Objects"]] for call in s3.deleted]
    assert [len(batch) for batch in batches] == [1000, 1000, 500]
    assert len({key for batch in batches for key in batch}) == 2500


def test_a_listing_failure_deletes_nothing(monkeypatch):
    s3 = _paged_s3(1000, 1000, fail_after=1)
    monkeypatch.setattr(storage_service, "get_s3_client", lambda **config: s3)
    with pytest.raises(ConnectionError):
        storage_service.delete_user_files("u")
    assert s3.deleted == []
