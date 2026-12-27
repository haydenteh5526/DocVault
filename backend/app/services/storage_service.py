import re
import unicodedata
import uuid
from urllib.parse import quote

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError, HTTPClientError
from botocore.exceptions import ConnectionError as StorageConnectionError

from app.config import settings

# An owner who deletes several documents waits for each one, so an unreachable store must fail soon. botocore's own
# limits add up to almost two minutes a file.
_QUICK = {"connect_timeout": 3, "read_timeout": 10, "retries": {"total_max_attempts": 2}}
# Storage did not answer at all. Any other error is about the one object asked for.
UNREACHABLE = (StorageConnectionError, HTTPClientError)


def get_s3_client(endpoint: str | None = None, **config):
    """`config` adds botocore settings, such as timeouts, for one call."""
    # Resolve endpoint: explicit arg > configured endpoint > None (real AWS S3).
    resolved_endpoint = endpoint or settings.S3_ENDPOINT or None
    # When talking to real AWS S3 (no custom endpoint), sign with the deployment
    # region and let boto3 resolve credentials from the environment / IAM task
    # role (empty keys -> None). Against a local S3-compatible server, keep the
    # explicit keys and the us-east-1 signing region, so local behaviour is unchanged.
    if resolved_endpoint is None:
        region = settings.AWS_REGION
        access_key = settings.S3_ACCESS_KEY or None
        secret_key = settings.S3_SECRET_KEY or None
    else:
        region = "us-east-1"
        access_key = settings.S3_ACCESS_KEY
        secret_key = settings.S3_SECRET_KEY
    return boto3.client(
        "s3",
        endpoint_url=resolved_endpoint,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        config=Config(signature_version="s3v4", **config),
        region_name=region,
    )


def upload_file(file_bytes: bytes, user_id: str, filename: str, content_type: str) -> str:
    s3 = get_s3_client()
    ext = filename.rsplit(".", 1)[-1] if "." in filename else "bin"
    key = f"users/{user_id}/{uuid.uuid4()}.{ext}"
    s3.put_object(
        Bucket=settings.S3_BUCKET,
        Key=key,
        Body=file_bytes,
        ContentType=content_type,
    )
    return key


_FILE_EXTENSION = re.compile(r"\.(?:pdf|jpe?g|png|webp)$", re.IGNORECASE)
# Marks that reverse the direction of text, so "gpj.exe" can be made to look like "exe.jpg".
_DIRECTION_MARKS = dict.fromkeys([0x200E, 0x200F, *range(0x202A, 0x202F), *range(0x2066, 0x206A)])
# File systems allow 255 bytes. This leaves room for the "(1)" a browser adds to a second copy.
_MAX_NAME_BYTES = 240


def download_name(title: str, key: str) -> str:
    """A file name for the document's title that every system accepts, with the stored file's extension."""
    title = re.sub(r"\s+", " ", title).strip()
    extension = _FILE_EXTENSION.search(key) or _FILE_EXTENSION.search(title)
    ending = extension.group().lower() if extension else ""
    stem = "".join(c for c in _FILE_EXTENSION.sub("", title) if unicodedata.category(c) not in ("Cc", "Cs"))
    stem = re.sub(r'[\\/:*?"<>|]', "-", stem.translate(_DIRECTION_MARKS)).strip(" .")
    stem = stem.encode()[:_MAX_NAME_BYTES - len(ending)].decode(errors="ignore").rstrip(" .")
    return (stem or "document") + ending


def get_presigned_url(key: str, expires_in: int = 900, download_as: str | None = None) -> str:
    """A link to view the file, or one that saves it under `download_as` (from `download_name`)."""
    # Sign with the public endpoint so the browser-facing URL has a valid signature
    s3 = get_s3_client(endpoint=settings.S3_PUBLIC_ENDPOINT)
    params = {"Bucket": settings.S3_BUCKET, "Key": key}
    if download_as:
        # Older browsers read the plain name; the others read the encoded one, which can hold any character.
        plain = re.sub(r"[^\x20-\x7e]", "_", download_as)
        params["ResponseContentDisposition"] = (
            f"attachment; filename=\"{plain}\"; filename*=UTF-8''{quote(download_as, safe='')}"
        )
    return s3.generate_presigned_url(
        "get_object",
        Params=params,
        ExpiresIn=expires_in,
    )


def delete_file(key: str) -> None:
    """Remove an object. One that is already gone counts as removed, so a delete can be tried again."""
    s3 = get_s3_client(**_QUICK)
    try:
        s3.delete_object(Bucket=settings.S3_BUCKET, Key=key)
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") not in ("NoSuchKey", "404"):
            raise


def delete_user_files(user_id: str) -> int:
    """Delete every object owned by a user and return the number removed.

    Listing by the user prefix also catches orphaned objects that no longer
    have a matching database row. Everything is listed before anything is
    deleted, so a failed listing leaves every file in place. S3 accepts at most
    1,000 keys per bulk delete request.
    """
    # The account row stays locked meanwhile, so give up sooner than an upload would.
    s3 = get_s3_client(**_QUICK)
    pages = s3.get_paginator("list_objects_v2").paginate(Bucket=settings.S3_BUCKET, Prefix=f"users/{user_id}/")
    objects = [{"Key": item["Key"]} for page in pages for item in page.get("Contents", [])]
    for start in range(0, len(objects), 1000):
        batch = objects[start:start + 1000]
        reply = s3.delete_objects(Bucket=settings.S3_BUCKET, Delete={"Objects": batch, "Quiet": True})
        # A file S3 could not remove is reported inside a successful reply.
        if failed := reply.get("Errors"):
            raise RuntimeError(f"Storage kept {len(failed)} file(s) of a deleted account")
    return len(objects)


def download_file(key: str) -> tuple[bytes, str]:
    """Fetch an object's bytes and content type from S3."""
    s3 = get_s3_client()
    obj = s3.get_object(Bucket=settings.S3_BUCKET, Key=key)
    return obj["Body"].read(), obj.get("ContentType", "application/octet-stream")


def ensure_bucket_exists() -> None:
    s3 = get_s3_client()
    try:
        s3.head_bucket(Bucket=settings.S3_BUCKET)
    except s3.exceptions.ClientError:
        s3.create_bucket(Bucket=settings.S3_BUCKET)
