from lok_sabha_rag.core.search_terms import search_terms
from lok_sabha_rag.core import bill_store, minister_store


def test_whole_terms_and_unrelated_words():
    assert search_terms('कवच') == search_terms('Kawach') == 'Kavach'
    assert search_terms('Kavach 2025') == 'Kavach 2025'
    assert search_terms('कवचधारी') == 'कवचधारी'
    assert search_terms('कवच 2026') == 'Kavach 2026'


def test_bill_terms(monkeypatch):
    rows = [{'title': 'The Goods and Services Tax Bill'}, {'title': 'Amongst people'}, {'title': 'Finance Bill'}]
    monkeypatch.setattr(bill_store, 'catalogue', lambda: {'records': rows})
    assert bill_store.list_bills('GST')['records'] == rows[:1]
    assert bill_store.list_bills('वित्त विधेयक')['records'] == rows[2:]
    assert bill_store.list_bills('कवच')['total'] == 0
