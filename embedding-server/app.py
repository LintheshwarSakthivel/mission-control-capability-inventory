"""Embedding server: serves one Sentence Transformers model over an OpenAI-style API."""
import json
import logging
import os
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel
from sentence_transformers import SentenceTransformer

from capability_text import content_hash, embedding_text

# Settings come from the environment; embedding-server/.env fills in any that are not already set.
load_dotenv(Path(__file__).with_name(".env"))

MODEL_ID = os.environ.get("MODEL_ID", "microsoft/harrier-oss-v1-0.6b")
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8000"))
# Default: the repository's logs/ folder.
LOG_DIR = Path(os.environ.get("LOG_DIR") or Path(__file__).resolve().parent.parent / "logs")
state = {}

# One JSON object per line in logs/embedding-server.log. Vectors are never logged.
LOG_DIR.mkdir(parents=True, exist_ok=True)
_logger = logging.getLogger("embedding-server")
_logger.setLevel(logging.INFO)
_logger.propagate = False
_logger.addHandler(logging.FileHandler(LOG_DIR / "embedding-server.log", encoding="utf-8"))


def log(event: str, run_id: str | None = None, **fields):
    """run_id is the X-Run-Id header, which links these lines to the caller's own log."""
    line = {
        "time": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
        "service": "embedding-server",
        "event": event,
        "runId": run_id,
        **fields,
    }
    _logger.info(json.dumps(line, ensure_ascii=False))


def elapsed_ms(start: float) -> int:
    return round((time.perf_counter() - start) * 1000)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Loaded once; the first start downloads the weights into the Hugging Face cache.
    start = time.perf_counter()
    state["model"] = SentenceTransformer(MODEL_ID, model_kwargs={"dtype": "auto"})
    log("startup", model=MODEL_ID, dimensions=state["model"].get_embedding_dimension(), loadMs=elapsed_ms(start))
    yield


app = FastAPI(title="Embedding server", lifespan=lifespan)


class EmbeddingRequest(BaseModel):
    model: str | None = None
    input: str | list[str]


class UseCaseEmbeddingRequest(BaseModel):
    manifests: list[dict]


@app.get("/health")
def health():
    return {
        "status": "ok",
        "model": MODEL_ID,
        "dimensions": state["model"].get_embedding_dimension(),
    }


@app.post("/v1/embeddings")
def embeddings(request: EmbeddingRequest, x_run_id: str | None = Header(default=None)):
    if request.model not in (None, MODEL_ID):
        raise HTTPException(400, f"This server only serves {MODEL_ID}")
    texts = [request.input] if isinstance(request.input, str) else request.input
    if not texts:
        raise HTTPException(400, "input is empty")
    # Texts are embedded as given. A search query must already carry the model's
    # "Instruct: ...\nQuery: " prefix; stored documents take none.
    start = time.perf_counter()
    try:
        vectors = state["model"].encode(texts, normalize_embeddings=True)
    except Exception as error:
        log("embeddings", x_run_id, texts=len(texts), durationMs=elapsed_ms(start), status="failed", error=str(error))
        raise HTTPException(500, f"The model failed: {error}") from error
    log("embeddings", x_run_id, texts=len(texts), durationMs=elapsed_ms(start), status="ok")
    return {
        "object": "list",
        "model": MODEL_ID,
        "data": [
            {"object": "embedding", "index": i, "embedding": vector.tolist()}
            for i, vector in enumerate(vectors)
        ],
    }


@app.post("/v1/use-case-embeddings")
def use_case_embeddings(request: UseCaseEmbeddingRequest, x_run_id: str | None = Header(default=None)):
    manifests = request.manifests
    if not manifests:
        raise HTTPException(400, "manifests is empty")

    contents: list[str] = []
    for manifest in manifests:
        if not isinstance(manifest, dict):
            raise HTTPException(400, "each manifest must be an object")
        content = embedding_text(manifest)
        if not content:
            raise HTTPException(400, "manifest produced empty embedding text")
        contents.append(content)

    start = time.perf_counter()
    try:
        vectors = state["model"].encode(contents, normalize_embeddings=True)
    except Exception as error:
        log(
            "use_case_embeddings",
            x_run_id,
            manifests=len(contents),
            durationMs=elapsed_ms(start),
            status="failed",
            error=str(error),
        )
        raise HTTPException(500, f"The model failed: {error}") from error

    log(
        "use_case_embeddings",
        x_run_id,
        manifests=len(contents),
        durationMs=elapsed_ms(start),
        status="ok",
    )
    return {
        "model": MODEL_ID,
        "dimensions": state["model"].get_embedding_dimension(),
        "data": [
            {"content": content, "embedding": vector.tolist()}
            for content, vector in zip(contents, vectors)
        ],
    }


class CapabilityItem(BaseModel):
    manifest: dict  # the capability as GET /capabilities returns it
    contentHash: str | None = None  # hash already stored for it, if any


class CapabilityEmbeddingRequest(BaseModel):
    capabilities: list[CapabilityItem]
    dependencyNames: dict[str, str] = {}  # id -> name, for dependencies in the catalogue
    force: bool = False  # embed even when the stored hash matches
    dryRun: bool = False  # build text and hashes only; do not run the model


@app.post("/v1/capability-embeddings")
def capability_embeddings(request: CapabilityEmbeddingRequest, x_run_id: str | None = Header(default=None)):
    """Builds each capability's text, hashes it and embeds the ones that changed."""
    start = time.perf_counter()
    log("request", x_run_id, capabilities=len(request.capabilities), force=request.force, dryRun=request.dryRun)

    def log_capability(result: dict, status: str, **fields):
        log("capability", x_run_id, id=result["id"], contentHash=result["contentHash"],
            content=result["content"], status=status, **fields)

    results, pending = [], []
    for item in request.capabilities:
        content = embedding_text(item.manifest, request.dependencyNames)
        digest = content_hash(MODEL_ID, content)
        unchanged = not request.force and item.contentHash == digest
        result = {
            "id": item.manifest.get("id"),
            "contentHash": digest,
            "unchanged": unchanged,
            "content": content,
            "embedding": None,
        }
        results.append(result)
        if unchanged:
            log_capability(result, "unchanged")
        elif request.dryRun:
            log_capability(result, "dry_run")
        else:
            pending.append(result)

    encode_ms = 0
    if pending:
        encode_start = time.perf_counter()
        try:
            vectors = state["model"].encode([r["content"] for r in pending], normalize_embeddings=True)
        except Exception as error:
            for result in pending:
                log_capability(result, "failed", error=str(error))
            log("request_end", x_run_id, embedded=0, unchanged=sum(r["unchanged"] for r in results),
                durationMs=elapsed_ms(start), encodeMs=elapsed_ms(encode_start), status="failed", error=str(error))
            raise HTTPException(500, f"The model failed: {error}") from error
        encode_ms = elapsed_ms(encode_start)
        for result, vector in zip(pending, vectors):
            result["embedding"] = vector.tolist()
            log_capability(result, "embedded", dimensions=len(result["embedding"]))

    log("request_end", x_run_id, embedded=len(pending), unchanged=sum(r["unchanged"] for r in results),
        durationMs=elapsed_ms(start), encodeMs=encode_ms, status="ok")
    return {
        "model": MODEL_ID,
        "dimensions": state["model"].get_embedding_dimension(),
        "data": results,
    }


if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT)
