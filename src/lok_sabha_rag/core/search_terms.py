"""Common spelling variants for searches over English parliamentary records."""
import re

# Keep unknown terms intact so they cannot silently broaden a search.
_TERMS = {
    'कवच': 'Kavach', 'kawach': 'Kavach',
    'रेलवे': 'railway', 'रेल': 'railway', 'रेल सुरक्षा': 'railway safety',
    'रेल मंत्री': 'railways minister', 'रेल मंत्रालय': 'railways',
    'शिक्षा': 'education', 'स्वास्थ्य': 'health', 'कृषि': 'agriculture',
    'वित्त': 'finance', 'वित्त विधेयक': 'finance bill',
    'बिल': 'bill', 'विधेयक': 'bill', 'जीएसटी': 'goods and services tax',
    'मोदी': 'Modi', 'नरेंद्र मोदी': 'Narendra Modi',
}
# Python's word boundary splits Devanagari vowel marks. Match whole terms.
_PATTERN = re.compile(
    r'(?<![\w\u0900-\u097f])(?:'
    + '|'.join(map(re.escape, sorted(_TERMS, key=len, reverse=True)))
    + r')(?![\w\u0900-\u097f])', re.IGNORECASE
)


def search_terms(query: str) -> str:
    return _PATTERN.sub(lambda match: _TERMS[match.group().casefold()], query)
