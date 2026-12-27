"""Small serverless adapter for the same BGE query encoder and Qdrant REST operations."""
from functools import lru_cache
from threading import Lock
from types import SimpleNamespace
from pathlib import Path
import hashlib
import logging
import time

import httpx

# Signed download redirects must stay out of HTTP access logs.
logging.getLogger("httpx").setLevel(logging.WARNING)

_lock = Lock()
_base = "https://huggingface.co/qdrant/bge-small-en-v1.5-onnx-q/resolve/aa8f8b060edb00e03bfdd08813a2949946c8ba55/"


@lru_cache(maxsize=1)
def _encoder():
    import onnxruntime as ort
    from tokenizers import Tokenizer
    for attempt in range(2):
        try:
            model = httpx.get(_base + "model_optimized.onnx", follow_redirects=True, timeout=35).raise_for_status().content
            break
        except httpx.HTTPError:
            if attempt:
                raise
            time.sleep(0.5)
    if hashlib.sha256(model).hexdigest() != "51f1bd0addd6e859e42c2c8021a5e5461385bb676a649f4b269aa445449f2431":
        raise ValueError("BGE model integrity check failed")
    tokenizer = Tokenizer.from_file(str(Path(__file__).parents[1] / "resources/catalogues/tokenizer.json"))
    tokenizer.enable_truncation(max_length=512)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    return tokenizer, ort.InferenceSession(model, options, providers=["CPUExecutionProvider"])


@lru_cache(maxsize=64)
def encode(text):
    import numpy as np
    with _lock:
        tokenizer, session = _encoder()
    t = tokenizer.encode(text)
    inputs = {k: np.array([v], dtype=np.int64) for k,v in
              zip(("input_ids", "attention_mask", "token_type_ids"), (t.ids,t.attention_mask,t.type_ids))}
    cls = session.run(None, inputs)[0][0,0]
    return (cls / np.linalg.norm(cls)).tolist()


class Models:
    """Construct the same JSON filters as the Python SDK without its gRPC dependency."""
    Filter = FieldCondition = MatchValue = MatchAny = Range = SearchParams = dict

    @staticmethod
    def Document(text, model):
        if model != "BAAI/bge-small-en-v1.5":
            raise ValueError("Unexpected embedding model")
        return encode(text)


class Client:
    def __init__(self, url, api_key, timeout):
        url, api_key = url.strip(), (api_key or "").strip()
        if not url.startswith("https://") or not api_key:
            raise ValueError("Cloud search requires a secure endpoint and database key")
        self.http = httpx.Client(base_url=url.rstrip("/") + "/collections/",
                                 headers={"api-key":api_key}, timeout=timeout)

    def _post(self, collection, operation, **body):
        response = self.http.post(collection + "/points/" + operation,
                                  json={k:v for k,v in body.items() if v is not None})
        response.raise_for_status()
        return response.json()["result"]

    def collection_exists(self, name):
        response = self.http.get(name + "/exists")
        response.raise_for_status()
        return response.json()["result"]["exists"]

    def query_points(self, collection_name, query_filter, search_params, **kwargs):
        data = self._post(collection_name, "query", filter=query_filter, params=search_params, **kwargs)
        return SimpleNamespace(points=[SimpleNamespace(**p) for p in data["points"]])

    def scroll(self, collection_name, scroll_filter, **kwargs):
        data = self._post(collection_name, "scroll", filter=scroll_filter, **kwargs)
        return [SimpleNamespace(**p) for p in data["points"]], data["next_page_offset"]

    def count(self, collection_name, count_filter, exact):
        return SimpleNamespace(**self._post(collection_name, "count", filter=count_filter, exact=exact))
