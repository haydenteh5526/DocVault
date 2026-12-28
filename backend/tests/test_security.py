"""Tests for upload content validation and security response headers."""
import io

import pytest
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient
from PIL import Image

from app.main import app
from app.routers.documents import NOT_SUPPORTED, _validate_file_content

BASE = "http://test"


# --- content validation (pure function, no DB/S3) --------------------------

def test_valid_pdf_passes():
    assert _validate_file_content(b"%PDF-1.7\n...", "application/pdf") == "application/pdf"


@pytest.mark.parametrize("declared", ["image/jpeg", "image/png", "image/webp"])
@pytest.mark.parametrize(("format", "real"), [("JPEG", "image/jpeg"), ("PNG", "image/png"), ("WEBP", "image/webp")])
def test_an_image_keeps_the_type_it_really_is(declared, format, real):
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(buf, format=format)
    assert _validate_file_content(buf.getvalue(), declared) == real


def test_a_camera_jpeg_with_a_second_picture_is_a_jpeg():
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(buf, format="MPO", save_all=True, append_images=[Image.new("RGB", (8, 8))])
    assert _validate_file_content(buf.getvalue(), "image/jpeg") == "image/jpeg"


def test_empty_file_rejected():
    with pytest.raises(HTTPException) as exc:
        _validate_file_content(b"", "image/png")
    assert (exc.value.status_code, exc.value.detail) == (400, "This file is empty.")


def test_spoofed_image_rejected():
    # Declares image/png but the bytes are plain text.
    with pytest.raises(HTTPException) as exc:
        _validate_file_content(b"this is not an image", "image/png")
    assert (exc.value.status_code, exc.value.detail) == (400, NOT_SUPPORTED)


def test_an_image_type_that_is_not_accepted_is_rejected_whatever_it_claims():
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(buf, format="GIF")
    with pytest.raises(HTTPException) as exc:
        _validate_file_content(buf.getvalue(), "image/png")
    assert (exc.value.status_code, exc.value.detail) == (400, NOT_SUPPORTED)


def test_spoofed_pdf_rejected():
    with pytest.raises(HTTPException) as exc:
        _validate_file_content(b"not really a pdf", "application/pdf")
    assert (exc.value.status_code, exc.value.detail) == (400, NOT_SUPPORTED)


# --- security headers ------------------------------------------------------

@pytest.mark.asyncio
async def test_security_headers_present():
    async with AsyncClient(transport=ASGITransport(app=app), base_url=BASE) as c:
        res = await c.get("/health")
    assert res.headers.get("X-Content-Type-Options") == "nosniff"
    assert res.headers.get("X-Frame-Options") == "DENY"
    assert res.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
    assert "max-age=" in res.headers.get("Strict-Transport-Security", "")
