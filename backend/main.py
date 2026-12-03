
import os
import sys
import re
import time
import asyncio
import secrets
import threading
import concurrent.futures

from typing import Dict, List, Any, Optional

from fastapi import (
    FastAPI,
    UploadFile,
    File,
    HTTPException,
    Header
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

current_dir = os.path.dirname(os.path.abspath(__file__))

if current_dir not in sys.path:
    sys.path.insert(0, current_dir)

try:
    from tools import DataTools
    from agent import AnalysisAgent
except ImportError:
    from backend.tools import DataTools
    from backend.agent import AnalysisAgent


# --------------------------------------------------
# CONFIGURATION
# --------------------------------------------------

SESSION_TIMEOUT = int(
    os.getenv("SESSION_TIMEOUT_SECONDS", "3600")
)

MAX_FILE_SIZE = 25 * 1024 * 1024
MAX_FILES_PER_UPLOAD = 10

FRONTEND_URLS = os.getenv(
    "FRONTEND_URL",
    "http://localhost:5173"
)

ALLOWED_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in FRONTEND_URLS.split(",")
    if origin.strip()
]


# --------------------------------------------------
# FASTAPI APPLICATION
# --------------------------------------------------

app = FastAPI(
    title="F.R.I.D.A.Y. AI Engine",
    version="2.0.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Session-ID"],
)


# --------------------------------------------------
# SESSION MANAGEMENT
# --------------------------------------------------

sessions: Dict[str, Dict[str, Any]] = {}

session_lock = threading.RLock()

thread_pool = concurrent.futures.ThreadPoolExecutor(
    max_workers=4,
    thread_name_prefix="friday-worker"
)


def create_session() -> str:
    """
    Create an independent temporary workspace
    for one F.R.I.D.A.Y. user session.
    """

    session_id = secrets.token_urlsafe(32)

    user_tools = DataTools()
    user_agent = AnalysisAgent(user_tools)

    with session_lock:
        sessions[session_id] = {
            "tools": user_tools,
            "agent": user_agent,
            "last_activity": time.monotonic()
        }

    print("[F.R.I.D.A.Y.] New user session created.")

    return session_id


def get_session(session_id: Optional[str]) -> Dict[str, Any]:
    """Retrieve and refresh an active user session."""

    if not session_id:
        raise HTTPException(
            status_code=401,
            detail="Session ID missing. Please start a new session."
        )

    with session_lock:

        session = sessions.get(session_id)

        if session is None:
            raise HTTPException(
                status_code=401,
                detail="Session expired or invalid. Please start a new session."
            )

        elapsed = (
            time.monotonic() - session["last_activity"]
        )

        if elapsed > SESSION_TIMEOUT:
            sessions.pop(session_id, None)

            try:
                session["tools"].close()
            except Exception as exc:
                print(f"[SESSION CLEANUP ERROR] {exc}")

            raise HTTPException(
                status_code=401,
                detail="Your session has expired. Please start a new session."
            )

        session["last_activity"] = time.monotonic()

        return session


def cleanup_expired_sessions():
    """Remove inactive sessions and close their databases."""

    now = time.monotonic()
    expired_sessions = []

    with session_lock:

        for session_id, session in list(sessions.items()):

            elapsed = now - session["last_activity"]

            if elapsed > SESSION_TIMEOUT:
                expired_sessions.append(
                    sessions.pop(session_id)
                )

    for session in expired_sessions:

        try:
            session["tools"].close()
        except Exception as exc:
            print(f"[SESSION CLEANUP ERROR] {exc}")

    if expired_sessions:
        print(
            f"[F.R.I.D.A.Y.] Cleaned up "
            f"{len(expired_sessions)} expired session(s)."
        )


async def session_cleanup_loop():
    """Periodically clean up expired temporary workspaces."""

    while True:
        await asyncio.sleep(60)

        try:
            cleanup_expired_sessions()
        except Exception as exc:
            print(f"[CLEANUP LOOP ERROR] {exc}")


cleanup_task = None


@app.on_event("startup")
async def startup_event():

    global cleanup_task

    cleanup_task = asyncio.create_task(
        session_cleanup_loop()
    )

    print("[F.R.I.D.A.Y.] Core Active")
    print("[F.R.I.D.A.Y.] Temporary session management enabled.")


@app.on_event("shutdown")
async def shutdown_event():

    global cleanup_task

    if cleanup_task:
        cleanup_task.cancel()

    with session_lock:
        active_sessions = list(sessions.values())
        sessions.clear()

    for session in active_sessions:

        try:
            session["tools"].close()
        except Exception:
            pass

    thread_pool.shutdown(wait=False)

    print("[F.R.I.D.A.Y.] All temporary workspaces closed.")


# --------------------------------------------------
# SESSION ENDPOINT
# --------------------------------------------------

@app.post("/session")
async def start_session():

    session_id = create_session()

    return {
        "session_id": session_id,
        "expires_in": SESSION_TIMEOUT,
        "status": "active"
    }


# --------------------------------------------------
# CSV UTILITIES
# --------------------------------------------------

def sanitize_table_name(filename: str) -> str:

    base = os.path.splitext(filename)[0].lower()

    clean = re.sub(
        r"[^a-z0-9_]",
        "_",
        base
    )

    clean = re.sub(
        r"_+",
        "_",
        clean
    ).strip("_")

    if not clean or clean[0].isdigit():
        clean = "t_" + clean

    return clean


def _process_upload_batch(
    file_bytes_list: list,
    user_tools: DataTools
) -> dict:

    successfully_loaded = []

    for raw_bytes, filename in file_bytes_list:

        safe_name = sanitize_table_name(filename)

        user_tools.register_csv_bytes(
            raw_bytes,
            safe_name,
            filename
        )

        successfully_loaded.append(filename)

    full_schema = user_tools.get_complete_schema()
    all_tables = user_tools.get_table_names()

    print(
        f"[INGESTION PORTAL] Loaded "
        f"{len(successfully_loaded)} dataset(s)."
    )

    return {
        "filenames": successfully_loaded,
        "tables": all_tables,
        "schema": full_schema
    }


# --------------------------------------------------
# CSV UPLOAD ENDPOINT
# --------------------------------------------------

@app.post("/upload")
async def upload(
    files: List[UploadFile] = File(...),
    session_id: Optional[str] = Header(
        default=None,
        alias="X-Session-ID"
    )
):

    session = get_session(session_id)
    user_tools = session["tools"]

    if not files:
        raise HTTPException(
            status_code=400,
            detail="No files provided."
        )

    if len(files) > MAX_FILES_PER_UPLOAD:
        raise HTTPException(
            status_code=400,
            detail=f"Maximum {MAX_FILES_PER_UPLOAD} CSV files allowed per upload."
        )

    try:

        file_bytes_list = []

        for file in files:

            if (
                not file.filename
                or not file.filename.lower().endswith(".csv")
            ):
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid file type: {file.filename}"
                )

            content = await file.read(MAX_FILE_SIZE + 1)

            if len(content) > MAX_FILE_SIZE:
                raise HTTPException(
                    status_code=413,
                    detail=f"'{file.filename}' exceeds the 25 MB file limit."
                )

            if not content:
                raise HTTPException(
                    status_code=400,
                    detail=f"'{file.filename}' is empty."
                )

            file_bytes_list.append(
                (content, file.filename)
            )

        loop = asyncio.get_running_loop()

        result = await loop.run_in_executor(
            thread_pool,
            _process_upload_batch,
            file_bytes_list,
            user_tools
        )

        return result

    except HTTPException:
        raise

    except Exception as exc:

        print(f"[INGESTION ERROR] {exc}")

        raise HTTPException(
            status_code=500,
            detail=f"CSV processing failed: {str(exc)}"
        )

    finally:

        for file in files:
            await file.close()


# --------------------------------------------------
# CHAT ENDPOINT
# --------------------------------------------------

@app.post("/chat")
async def chat(
    payload: Dict,
    session_id: Optional[str] = Header(
        default=None,
        alias="X-Session-ID"
    )
):

    session = get_session(session_id)

    user_agent = session["agent"]
    user_tools = session["tools"]

    question = payload.get("message", "")

    if not isinstance(question, str):
        raise HTTPException(
            status_code=400,
            detail="Invalid question format."
        )

    question = question.strip()

    if not question:
        raise HTTPException(
            status_code=400,
            detail="Empty query."
        )

    # Always use the authenticated session's actual schema.
    # Do not trust schema data supplied by the browser.
    schema = user_tools.get_complete_schema()

    try:

        answer, sql = await user_agent.run_analysis(
            question,
            schema
        )

        return {
            "answer": answer,
            "sql": sql
        }

    except Exception as exc:

        print(f"[CHAT ERROR] {exc}")

        return JSONResponse(
            status_code=500,
            content={
                "answer": str(exc),
                "sql": None
            }
        )


# --------------------------------------------------
# HEALTH CHECK
# --------------------------------------------------

@app.get("/health")
async def health():

    return {
        "status": "online",
        "service": "F.R.I.D.A.Y. AI Engine"
    }
