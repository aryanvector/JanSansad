"""Refresh the Union roster from the Cabinet Secretariat's official table."""
import hashlib
import json
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from urllib.request import Request

from bs4 import BeautifulSoup

from import_minister_directory import ROOT, clean, split_portfolios
from lok_sabha_rag.core.https_client import urlopen

SOURCE = 'https://cabsec.gov.in/about-us/council-of-ministers'
RANKS = {
    'CABINET MINISTERS': 'Cabinet Minister',
    'MINISTERS OF STATE (INDEPENDENT CHARGE)': 'Minister of State (Independent Charge)',
    'MINISTERS OF STATE': 'Minister of State',
}


def refresh(raw, snapshot):
    soup = BeautifulSoup(raw, 'html.parser')
    table = next((t for t in soup.find_all('table')
                  if 'CABINET MINISTERS' in t.get_text() and 'Shri Narendra Modi' in t.get_text()), None)
    match = re.search(r'\(As on (\d{2}\.\d{2}\.\d{4})\)', soup.get_text(), re.I)
    if table is None or match is None:
        raise ValueError('Cabinet Secretariat roster table or source date is missing')
    as_of = datetime.strptime(match[1], '%d.%m.%Y').date().isoformat()
    scope = next(s for s in snapshot['jurisdictions'] if s['id'] == 'union')
    if scope.get('as_of') and as_of < scope['as_of']:
        raise ValueError('Source is older than the existing Union snapshot')

    fetched = datetime.now(timezone.utc).isoformat()
    previous = {re.sub(r'[^\w]', '', r['name'].casefold()): r
                for r in snapshot['records'] if r['jurisdiction_id'] == 'union'}
    rows = []
    rank = 'Prime Minister'
    for tr in table.find_all('tr'):
        cells = [clean(c.get_text(' ', strip=True)) for c in tr.find_all(['th', 'td'], recursive=False)]
        if len(cells) == 1 and cells[0].upper() in RANKS:
            rank = RANKS[cells[0].upper()]
            continue
        if len(cells) == 2 and rank == 'Prime Minister' and cells[0].startswith('Shri Narendra Modi'):
            name, portfolio = cells
        elif len(cells) == 3 and rank != 'Prime Minister' and cells[0].strip('. ').isdigit():
            _, name, portfolio = cells
        else:
            continue
        identity = re.sub(r'[^\w]', '', name.casefold())
        row = previous.get(identity, {}).copy()
        row.pop('transcription_source', None)
        row.pop('transcription_as_of', None)
        row.update(id='M_'+hashlib.sha256(('union:'+identity).encode()).hexdigest()[:20],
                   name=name, rank=rank, level='union',
                   jurisdiction_id='union', jurisdiction=scope['name'],
                   portfolios=split_portfolios(portfolio), portfolio_text=portfolio,
                   source_url=SOURCE, as_of=as_of, fetched_at=fetched, order=len(rows))
        rows.append(row)

    ranks = Counter(row['rank'] for row in rows)
    if (len(rows) < 50 or ranks['Prime Minister'] != 1 or set(ranks) != {'Prime Minister', *RANKS.values()}
            or len({row['id'] for row in rows}) != len(rows) or any(not row['portfolios'] for row in rows)):
        raise ValueError(f'Unexpected Union roster structure: {dict(ranks)}')
    scope.update(as_of=as_of, fetched_at=fetched, source_url=SOURCE, record_count=len(rows),
                 source_sha256=hashlib.sha256(raw).hexdigest(),
                 note='Names and portfolios transcribed from the dated Cabinet Secretariat roster.')
    snapshot['records'] = rows + [r for r in snapshot['records'] if r['jurisdiction_id'] != 'union']
    snapshot['generated_at'] = fetched
    return as_of, len(rows)


if __name__ == '__main__':
    path = ROOT / 'src/lok_sabha_rag/resources/ministers.json'
    data = json.loads(path.read_text(encoding='utf-8'))
    if len(sys.argv) > 1:
        from pathlib import Path
        raw = Path(sys.argv[1]).read_bytes()
    else:
        with urlopen(Request(SOURCE, headers={'User-Agent': 'JanSansad/1.0'}), timeout=20) as response:
            raw = response.read(2_000_001)
    if len(raw) > 2_000_000:
        raise ValueError('Union roster response exceeds the size limit')
    as_of, count = refresh(raw, data)
    staged = path.with_suffix('.pending')
    staged.write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    staged.replace(path)
    print(f'Updated {count} Union roster entries as of {as_of}')
