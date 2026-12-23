"""Public Trends series and user-supplied counts. Never scale an index into searches."""
import csv
import io
import json
import re
import time
from collections import OrderedDict
from email.utils import parsedate_to_datetime
from math import ceil
from threading import Lock

import requests

WINDOWS = {'1h': 'now 1-H', '1d': 'now 1-d', '7d': 'now 7-d', '1m': 'today 1-m', '1y': 'today 12-m'}
_cache = OrderedDict()
_lock = Lock()
_retry_after = 0


def retry_seconds():
    return max(1, _retry_after - int(time.time()))


def cooldown_seconds(value):
    if value.isdigit():
        return max(300, int(value))
    try:
        return max(300, ceil(parsedate_to_datetime(value).timestamp() - time.time()))
    except (ValueError, TypeError, OverflowError):
        return 300


def _read(session, path, params):
    response = session.get('https://trends.google.com/trends/api/' + path,
                           params=params, timeout=(4, 9))
    response.raise_for_status()
    # Google prepends an XSSI guard on both resources.
    return json.loads(response.text.split('\n', 1)[-1] if response.text.startswith(")]}'") else response.text)


_requests = Lock()


def timeline(term, market, platform, window):
    # Serialize chart lookups so simultaneous refreshes see the same cooldown.
    with _requests:
        return _timeline(term, market, platform, window)


def _timeline(term, market, platform, window):
    global _retry_after
    key = (term.casefold(), market, platform, window)
    now = int(time.time())
    with _lock:
        old = _cache.get(key)
        if old and now - old['updated'] < (300 if window == '1h' else 600):
            return old
        if now < _retry_after:
            if old and now - old['updated'] < 3600:
                return dict(old, stale=True)
            raise ValueError('Rate limited')
    params = {'hl': 'en-US', 'tz': 0}
    query = {'comparisonItem': [{'keyword': term, 'geo': '' if market == 'WORLD' else market,
                                 'time': WINDOWS[window]}],
             'category': 0, 'property': 'youtube' if platform == 'youtube' else ''}
    try:
        with requests.Session() as session:
            session.headers.update({'Accept-Language': 'en-US,en;q=0.9',
                                    'Referer': 'https://trends.google.com/trends/explore'})
            result = _read(session, 'explore', dict(params, req=json.dumps(query)))
            widget = next(w for w in result['widgets'] if w['id'] == 'TIMESERIES')
            data = _read(session, 'widgetdata/multiline',
                         dict(params, req=json.dumps(widget['request']), token=widget['token']))
        points = []
        for entry in data['default']['timelineData']:
            value = entry['value'][0]
            if isinstance(value, (int, float)) and 0 <= value <= 100:
                points.append({'time': int(entry['time']), 'value': value,
                               'partial': bool(entry.get('isPartial'))})
    except (requests.RequestException, KeyError, IndexError, ValueError, TypeError, StopIteration) as exc:
        limited = getattr(getattr(exc, 'response', None), 'status_code', None) == 429
        if limited:
            delay = exc.response.headers.get('Retry-After', '')
            with _lock:
                _retry_after = int(time.time()) + cooldown_seconds(delay)
        if old and now - old['updated'] < 3600:
            return dict(old, stale=True)
        raise ValueError('Rate limited' if limited else 'Interest data unavailable') from None
    result = dict(points=points, updated=now, stale=False)
    with _lock:
        _cache[key] = result
        _cache.move_to_end(key)
        while len(_cache) > 120:
            _cache.popitem(last=False)
    return result


def parse_counts(data):
    text = data.decode('utf-16' if data.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig')
    first = text.splitlines()[0] if text else ''
    rows = csv.DictReader(io.StringIO(text), delimiter='\t' if '\t' in first else ';' if ';' in first else ',')
    fields = {h.strip().casefold(): h for h in rows.fieldnames or []}
    if 'keyword' not in fields or not any(k in fields for k in WINDOWS):
        raise ValueError()
    items = []
    seen = set()
    for row in rows:
        term = (row.get(fields['keyword']) or '').strip()
        if not term:
            continue
        key = ' '.join(term.casefold().split())
        if key in seen or len(term) > 150 or len(items) >= 5000:
            raise ValueError()
        seen.add(key)
        counts = {}
        for period in WINDOWS:
            value = (row.get(fields.get(period, '')) or '').strip()
            if not value or value in ('-', '—'):
                continue
            if not re.fullmatch(r'(?:\d{1,15}|\d{1,3}(?:,\d{3}){1,4})', value):
                raise ValueError()
            counts[period] = int(value.replace(',', ''))
        if counts:
            items.append(dict(term=term, counts=counts))
    if not items:
        raise ValueError()
    return items
