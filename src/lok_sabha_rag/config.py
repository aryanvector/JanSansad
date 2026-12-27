"""Centralized configuration — reads from environment variables with sensible defaults.

Override any value by setting the corresponding env var in .env or your shell:

    QDRANT_COLLECTION=lok_sabha_questions_sample uv run python main.py
"""
from __future__ import annotations

import os
from pathlib import Path

# -- HuggingFace --
HF_DATASET_REPO: str = os.getenv("HF_DATASET_REPO", "opensansad/lok-sabha-qa")
HF_RAG_DATA_REPO: str = os.getenv("HF_RAG_DATA_REPO", "opensansad/lok-sabha-rag-data")

# -- Qdrant --
QDRANT_HOST: str = os.getenv("QDRANT_HOST", "localhost")
QDRANT_PORT: int = int(os.getenv("QDRANT_PORT", "6333"))
QDRANT_COLLECTION: str = os.getenv("QDRANT_COLLECTION", "lok_sabha_questions")

# -- Embedding --
EMBEDDING_MODEL: str = os.getenv("EMBEDDING_MODEL", "BAAI/bge-small-en-v1.5")

# -- Data paths (RAG-specific outputs: chunks, snapshots, metadata.db) --
# Vercel bundles public records as read-only files. Local imports keep their existing paths.
BUNDLE = Path(__file__).resolve().parent / "resources" / "catalogues"
if os.getenv("VERCEL") and BUNDLE.is_dir():
    os.environ.setdefault("DATA_DIR", str(BUNDLE))
    os.environ.setdefault("METADATA_DB_PATH", "/tmp/jansansad/metadata.db")

DATA_DIR: Path = Path(os.getenv("DATA_DIR", "data"))
CACHE_DIR = Path("/tmp/jansansad") if os.getenv("VERCEL") else DATA_DIR
METADATA_DB_PATH: Path = Path(os.getenv("METADATA_DB_PATH", "data/metadata.db"))


def unpack_snapshot(relative):
    """Unpack a read-only database once per serverless instance."""
    import lzma, shutil, tempfile
    target = CACHE_DIR / relative
    archive = DATA_DIR / (relative + ".xz")
    if target.exists() or not archive.is_file():
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
        try:
            with lzma.open(archive, "rb") as stream:
                shutil.copyfileobj(stream, tmp)
        except Exception:
            tmp.close()
            Path(tmp.name).unlink(missing_ok=True)
            raise
    Path(tmp.name).replace(target)
    return target
