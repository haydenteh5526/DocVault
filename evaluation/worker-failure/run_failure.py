"""Run the worker failure scenarios in README.md on the disposable `dvfailure` Compose project.

up    start the stack (phase A), migrate, check the keys are blank
run   scenarios F1 to F6, once each, writing events.json and the container logs to --out
down  remove the project's containers, volumes, network and images
"""
import argparse
import io
import json
import math
import os
import re
import secrets
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx
from PIL import Image, ImageDraw, ImageFont

REPO = Path(__file__).resolve().parents[2]
SKILL = REPO / ".claude/skills/verify-docvault"
PROJECT = "dvfailure"
SERVICES = ["api", "worker", "db", "storage", "redis", "mailpit", "ollama"]
API = "http://127.0.0.1:8971"
PORTS = {"VERIFY_API_PORT": "8971", "VERIFY_MAIL_PORT": "8972", "VERIFY_S3_PORT": "8973", "VERIFY_WEB_PORT": "3971"}
OLLAMA = "http://ollama:11434"
TARGET_OCR_S = 120

events: list[dict] = []
current = "setup"


def log(event: str, **data) -> None:
    entry = {"at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"), "scenario": current, "event": event, **data}
    events.append(entry)
    print(json.dumps(entry), flush=True)


def compose(*args: str, ollama: str = "", check: bool = True) -> str:
    command = [
        "docker", "compose", "-p", PROJECT, "--project-directory", str(REPO), "--env-file", str(SKILL / "verify.env"),
        "-f", str(REPO / "docker-compose.yml"), "-f", str(SKILL / "compose.verify.yml"),
        "-f", str(Path(__file__).with_name("compose.failure.yml")), *args,
    ]
    result = subprocess.run(
        command, cwd=REPO, env={**os.environ, **PORTS, "FAILURE_OLLAMA_URL": ollama},
        capture_output=True, text=True, encoding="utf-8",
    )
    if check and result.returncode:
        sys.exit(f"docker compose {' '.join(args[:3])} failed:\n{result.stderr[-3000:]}")
    return result.stdout


def sql(query: str) -> str:
    return compose("exec", "-T", "db", "psql", "-U", "docvault", "-d", "docvault", "-At", "-c", query).strip()


def ready() -> dict:
    response = httpx.get(f"{API}/health/ready", timeout=60)
    return {"http": response.status_code, **response.json()}


def wait_ready(worker: str | None = None, timeout: float = 240) -> dict:
    end = time.monotonic() + timeout
    body: dict = {}
    while time.monotonic() < end:
        try:
            body = ready()
            checks = body["checks"]
            if body["http"] == 200 and (worker is None or checks["worker"] == worker):
                return body
        except (httpx.HTTPError, KeyError, ValueError):
            pass
        time.sleep(1)
    raise RuntimeError(f"not ready with worker {worker!r} after {timeout} s: {body}")


def probe_keys() -> None:
    source = (SKILL / "scripts/stack.mjs").read_text(encoding="utf-8")
    keys = re.findall(r"'([A-Z0-9_]+)'", re.search(r"const KEYS = \[(.*?)\];", source, re.S).group(1))
    assert len(keys) > 10 and "OLLAMA_URL" in keys
    script = f"import os,json;print(json.dumps({{k: os.environ.get(k, '') if k == 'OLLAMA_URL' else bool(os.environ.get(k)) for k in {keys}}}))"
    for service in ("api", "worker"):
        found = json.loads(compose("exec", "-T", service, "python", "-c", script).strip().splitlines()[-1])
        ollama = found.pop("OLLAMA_URL")
        assert not any(found.values()), f"{service} has outside-service keys set: {[k for k, v in found.items() if v]}"
        log("keys blank", service=service, keys=len(found), ollama_url=ollama)


def worker_state() -> dict:
    name = f"{PROJECT}-worker-1"
    out = subprocess.run(["docker", "inspect", name, "--format", "{{json .State}}"], capture_output=True, text=True).stdout
    state = json.loads(out)
    return {"status": state["Status"], "exit_code": state["ExitCode"], "health": state.get("Health", {}).get("Status")}


# --- synthetic documents ------------------------------------------------------------------------

BILLS = {
    "F1": ("Fernhill Energy", "PERIWINKLE", "41.10"),
    "F2": ("Larkfield Gas", "TAMARISK", "52.20"),
    "F5": ("Ashgrove Broadband", "MARIGOLD", "63.30"),
    "F6-1": ("Oakmount Electric", "JUNIPER", "74.40"),
    "F6-2": ("Millbrook Water", "SAFFRON", "85.50"),
}


def bill(key: str) -> bytes:
    supplier, word, amount = BILLS[key]
    image = Image.new("RGB", (1240, 1000), "white")
    draw = ImageDraw.Draw(image)
    lines = [
        supplier, "SYNTHETIC TEST BILL", f"Account name: {word} HOUSE", f"Amount due: EUR {amount}",
        "Due date: 12 January 2027", "Billing period: 1 December 2026 to 31 December 2026",
    ]
    for number, line in enumerate(lines):
        draw.text((90, 90 + number * 120), line, fill="black", font=ImageFont.load_default(44))
    buffer = io.BytesIO()
    image.save(buffer, "PNG")
    return buffer.getvalue()


def long_pdf(pages: int) -> bytes:
    """A4 pages of dense print at 200 dpi, stored as images so each one needs OCR."""
    words = "meter reading supply standing charge household account estimate tariff winter kettle lamp record notice".split()
    font = ImageFont.load_default(26)
    images = []
    for page in range(pages):
        image = Image.new("L", (1654, 2339), 248)
        draw = ImageDraw.Draw(image)
        draw.text((100, 60), f"Synthetic record, page {page + 1}", fill=20, font=font)
        for line in range(58):
            text = " ".join(words[(page * 7 + line * 5 + i * 3) % len(words)] for i in range(13))
            draw.text((100, 120 + line * 37), f"{page * 58 + line + 1} {text}", fill=20, font=font)
        images.append(image)
    buffer = io.BytesIO()
    images[0].save(buffer, "PDF", save_all=True, append_images=images[1:], resolution=200, quality=20)
    data = buffer.getvalue()
    assert len(data) < 20 * 1024 * 1024, f"{len(data)} bytes is over the upload limit"
    return data


def size_long_pdf() -> bytes:
    sample = 5
    script = (
        "import sys,time;from app.services.ocr_service import extract_text;data=sys.stdin.buffer.read();"
        "t=time.perf_counter();text=extract_text(data,'application/pdf');print(time.perf_counter()-t, len(text))"
    )
    result = subprocess.run(
        ["docker", "exec", "-i", f"{PROJECT}-worker-1", "python", "-c", script], input=long_pdf(sample), capture_output=True,
    )
    seconds, characters = result.stdout.decode().split()[-2:]
    pages = math.ceil(TARGET_OCR_S / (float(seconds) / sample))
    data = long_pdf(pages)
    log("long PDF sized", sample_pages=sample, sample_seconds=round(float(seconds), 1), sample_characters=int(characters),
        pages=pages, bytes=len(data))
    return data


# --- one scenario's account ---------------------------------------------------------------------


class Account:
    def __init__(self, name: str):
        self.email = f"failure-{name.lower()}@example.com"
        password = f"Failure-{secrets.token_urlsafe(9)}"
        compose("exec", "-T", "-e", "ALLOW_E2E_SEED=true", "-e", f"E2E_SEED_EMAIL={self.email}",
                "-e", f"E2E_SEED_PASSWORD={password}", "api", "python", "scripts/seed_e2e_user.py")
        self.http = httpx.Client(base_url=API, timeout=180)
        response = self.http.post("/api/v1/auth/login", json={"email": self.email, "password": password})
        response.raise_for_status()
        self.http.headers["Authorization"] = f"Bearer {response.json()['access_token']}"

    def upload(self, name: str, data: bytes, content_type: str) -> str:
        started = time.monotonic()
        response = self.http.post("/api/v1/documents", files={"file": (name, data, content_type)})
        body = response.json()
        log("upload", file=name, http=response.status_code, status=body.get("processing_status"), document=body.get("id"),
            seconds=round(time.monotonic() - started, 1))
        return body["id"]

    def retry(self, document: str) -> None:
        response = self.http.post(f"/api/v1/documents/{document}/reprocess")
        try:
            status = response.json().get("processing_status")
        except ValueError:
            status = response.text[:200]
        log("try again", http=response.status_code, status=status)

    def status(self, document: str) -> str:
        # The list does not write to the row, unlike GET /documents/{id}.
        documents = self.http.get("/api/v1/documents").json()["documents"]
        return next(d["processing_status"] for d in documents if d["id"] == document)

    def follow(self, document: str, until: set[str], timeout: float, seen: str | None = None) -> str:
        """Record each status change until one of `until` is reached."""
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            status = self.status(document)
            if status != seen:
                log("status", status=status, read_began=read_began(document))
                seen = status
            if status in until:
                return status
            time.sleep(1)
        log("status did not settle", status=seen, waited_s=timeout)
        return str(seen)


def read_began(document: str) -> str:
    return sql(f"SELECT processing_started_at FROM documents WHERE id = '{document}'")


def rows(document: str) -> None:
    log("rows", document=document,
        documents=int(sql(f"SELECT count(*) FROM documents WHERE user_id = (SELECT user_id FROM documents WHERE id = '{document}')")),
        chunks=int(sql(f"SELECT count(*) FROM doc_chunks WHERE document_id = '{document}'")),
        duplicate_chunks=int(sql(f"SELECT count(*) - count(DISTINCT chunk_index) FROM doc_chunks WHERE document_id = '{document}'")),
        zero_vectors=int(sql(
            f"SELECT count(*) FROM doc_chunks WHERE document_id = '{document}' AND embedding = array_fill(0, ARRAY[1536])::vector")))


def restart_worker() -> None:
    compose("restart", "-t", "2", "worker")
    wait_ready("ok")
    log("worker restarted for the next scenario")


def stop_worker() -> None:
    compose("stop", "worker")
    log("worker stopped", worker=worker_state())


def start_worker() -> None:
    compose("start", "worker")
    log("worker started")


# --- scenarios ----------------------------------------------------------------------------------


def f1() -> None:
    account = Account("F1")
    stop_worker()
    document = account.upload("f1-bill.png", bill("F1"), "image/png")
    log("health", ready=wait_ready("no heartbeat", 120))
    time.sleep(10)
    account.follow(document, {"pending", "failed"}, 5)
    start_worker()
    account.follow(document, {"complete", "failed"}, 120, "pending")
    log("health", ready=wait_ready("ok", 30))
    rows(document)


def f2() -> None:
    account = Account("F2")
    stop_worker()
    document = account.upload("f2-bill.png", bill("F2"), "image/png")
    account.follow(document, {"failed"}, 150)
    log("health", ready=ready())
    account.retry(document)
    start_worker()
    account.follow(document, {"complete", "failed"}, 120)
    time.sleep(20)  # both queued jobs finish
    account.follow(document, {"complete", "failed"}, 5)
    rows(document)


def f3(pdf: bytes) -> None:
    account = Account("F3")
    document = account.upload("f3-long-scan.pdf", pdf, "application/pdf")
    account.follow(document, {"processing"}, 30)
    time.sleep(5)
    subprocess.run(["docker", "kill", f"{PROJECT}-worker-1"], check=True, capture_output=True)
    log("worker killed", worker=worker_state(), status=account.status(document))
    start_worker()
    seen = account.follow(document, {"complete", "failed"}, 240, "processing")
    # The re-run can still start after a sweep, so keep watching.
    end = time.monotonic() + 150
    while time.monotonic() < end:
        status = account.status(document)
        if status != seen:
            log("status", status=status, read_began=read_began(document))
            seen = status
        time.sleep(1)
    log("final", status=seen, read_began=read_began(document), health=ready())
    rows(document)
    restart_worker()


def f4(pdf: bytes) -> None:
    account = Account("F4")
    document = account.upload("f4-long-scan.pdf", pdf, "application/pdf")
    account.follow(document, {"complete", "failed"}, 150)
    time.sleep(20)
    log("final", status=account.status(document), read_began=read_began(document))
    rows(document)
    restart_worker()


def f5() -> None:
    account = Account("F5")
    compose("stop", "redis")
    log("redis stopped")
    log("health", ready=ready())
    document = account.upload("f5-bill.png", bill("F5"), "image/png")
    rows(document)
    log("health", ready=ready(), worker=worker_state())
    compose("start", "redis")
    if worker_state()["status"] != "running":
        start_worker()
    log("redis started", ready=wait_ready("ok", 120))


def f6_phase_a(account: Account) -> str:
    document = account.upload("f6-first.png", bill("F6-1"), "image/png")
    account.follow(document, {"complete", "failed"}, 60)
    rows(document)
    return document


def f6(account: Account, first: str) -> None:
    second = account.upload("f6-second.png", bill("F6-2"), "image/png")
    account.follow(second, {"complete", "failed"}, 60)
    rows(second)
    for word, document in ((BILLS["F6-1"][1], first), (BILLS["F6-2"][1], second)):
        response = account.http.get("/api/v1/search", params={"q": word})
        found = [(r["document_id"], r["match_type"], r["chunk_text"]) for r in response.json()["results"]]
        log("search", word=word, printed_on=document, http=response.status_code, results=found)


def scenario(name: str, action, *args):
    global current
    current = name
    log("begin")
    try:
        return action(*args)
    except Exception as error:  # noqa: BLE001 - a broken scenario stays in the record
        log("scenario stopped", error=f"{type(error).__name__}: {error}")
        raise
    finally:
        log("end")


def up() -> None:
    if subprocess.run(["docker", "ps", "-aq", "--filter", f"label=com.docker.compose.project={PROJECT}"],
                      capture_output=True, text=True).stdout.strip():
        sys.exit(f"{PROJECT} already exists; run down first")
    compose("up", "-d", "--build", *SERVICES)
    wait_ready()
    compose("exec", "-T", "api", "alembic", "upgrade", "head")
    probe_keys()
    log("ready", health=wait_ready("ok", 120))


def run(out: Path) -> None:
    global current
    out.mkdir(parents=True, exist_ok=True)
    revision = subprocess.run(["git", "rev-parse", "HEAD"], cwd=REPO, capture_output=True, text=True).stdout.strip()
    try:
        log("run", commit=revision, migration=compose("exec", "-T", "api", "alembic", "current").strip())
        probe_keys()
        log("health", ready=wait_ready("ok", 120), worker=worker_state())
        pdf = size_long_pdf()
        scenario("F1", f1)
        scenario("F2", f2)
        scenario("F3", f3, pdf)
        scenario("F4", f4, pdf)
        current = "F6"
        account = Account("F6")
        first = scenario("F6", f6_phase_a, account)
        current = "phase B"
        save_logs(out, "phase-a")
        compose("up", "-d", "--no-deps", "--force-recreate", "api", "worker", ollama=OLLAMA)
        wait_ready("ok")
        probe_keys()
        log("ollama models", tags=compose("exec", "-T", "ollama", "ollama", "list", ollama=OLLAMA).strip())
        scenario("F5", f5)
        scenario("F6", f6, account, first)
    finally:
        (out / "events.json").write_text(json.dumps(events, indent=1) + "\n", encoding="utf-8", newline="\n")
        save_logs(out, "phase-b" if current not in {"setup", "F1", "F2", "F3", "F4"} else "phase-a")


def save_logs(out: Path, phase: str) -> None:
    for service in ("api", "worker"):
        lines = compose("logs", "--no-log-prefix", "--timestamps", service, check=False).splitlines()
        # Status polling and health checks would hide everything else.
        kept = [line for line in lines if not re.search(r"GET /(api/v1/documents|health)\b", line)]
        (out / f"{service}-{phase}.txt").write_text("\n".join(kept) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["up", "run", "down"])
    parser.add_argument("--out", type=Path)
    options = parser.parse_args()
    if options.command == "up":
        up()
    elif options.command == "run":
        if not options.out:
            sys.exit("run needs --out")
        run(options.out)
    else:
        print(compose("down", "--volumes", "--remove-orphans", "--rmi", "local"))
