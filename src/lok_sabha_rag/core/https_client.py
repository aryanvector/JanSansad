"""Use the native certificate store for outbound HTTPS on Windows."""
import ssl
import sys
from functools import lru_cache
from urllib.request import HTTPSHandler, build_opener as _build_opener


@lru_cache(maxsize=1)
def _tls_context():
    if sys.platform == 'win32':
        import truststore

        return truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    return ssl.create_default_context()


def build_opener(*handlers):
    return _build_opener(HTTPSHandler(context=_tls_context()), *handlers)


def urlopen(request, *, timeout):
    return build_opener().open(request, timeout=timeout)
