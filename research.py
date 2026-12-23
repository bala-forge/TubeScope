"""Public Google research and optional YouTube Data API lookups."""
import csv
import io
import json
import os
import re
import tempfile
import time
from threading import Lock
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree

import requests
from flask import Blueprint, request, jsonify

from engines.keywords import rank_keywords
from engines import regions
from engines.interest import WINDOWS, parse_counts, timeline, retry_seconds
from engines.trends import identity, score, snapshot

research = Blueprint('research', __name__)
REGIONS = 'IN US GB CA AU BR DE FR JP ID MX KR ZA PH PK SG AE IT ES NG BD NZ'.split()
SAMPLE = REGIONS[:10]
CACHE = Path(__file__).parent / '.research-cache'
TTL = 600
POOL = ThreadPoolExecutor(max_workers=8)


def region():
    geo = request.args.get('geo', 'IN').upper()
    return geo if geo in REGIONS + ['WORLD'] else 'IN'


def get(url, **params):
    response = requests.get(url, params=params, timeout=(4, 8))
    response.raise_for_status()
    return response.content


def parse_feed(xml, geo):
    rows = []
    for node in ElementTree.fromstring(xml).findall('./channel/item'):
        title = (node.findtext('title') or '').strip()
        if not title:
            continue
        traffic = node.findtext('{*}approx_traffic') or ''
        match = re.search(r'([\d.]+)\s*([KMB]?)', traffic.upper().replace(',', ''))
        count = int(float(match[1]) * 1000 ** (' KMB'.index(match[2]))) if match else None
        date = node.findtext('pubDate')
        pic = node.findtext('{*}picture') or ''
        news = []
        for story in node.findall('{*}news_item'):
            url = story.findtext('{*}news_item_url') or ''
            if urlsplit(url).scheme == 'https':
                news.append(dict(title=story.findtext('{*}news_item_title'),
                                 source=story.findtext('{*}news_item_source'), url=url))
        rows.append(dict(term=title, volume=count, geo=geo, stories=news[:3],
                         image=pic if pic.startswith('https://') else '',
                         started=int(parsedate_to_datetime(date).timestamp()) if date else None))
    return rows


def expand_trends(rows, geo, hours=None):
    """Supplement the capped RSS list from the same market's Trending Now page."""
    params = {'geo': geo, 'hl': 'en-US'}
    if hours is not None:
        params['hours'] = hours
    page = get('https://trends.google.com/trending', **params).decode()
    marker = re.search(r"AF_initDataCallback\(\{key: 'ds:0'.*?data:", page)
    if not marker:
        return rows
    data, _ = json.JSONDecoder().raw_decode(page, marker.end())
    seen = {identity(row) for row in rows}
    combined = list(rows)
    for entry in data[1]:
        if (not isinstance(entry, list) or len(entry) < 7 or entry[2] != geo
                or not isinstance(entry[0], str) or not entry[0].strip()
                or not isinstance(entry[3], list) or not entry[3]
                or not isinstance(entry[3][0], int) or not isinstance(entry[6], int)):
            continue
        item = dict(term=entry[0].strip(), geo=geo, volume=entry[6],
                    started=entry[3][0], stories=[], image='')
        key = identity(item)
        if key not in seen:
            seen.add(key)
            combined.append(item)
    return combined


def feed(geo, refresh):
    file = CACHE / f'{geo}.json'
    old = None
    try:
        old = json.loads(file.read_text())
        age = time.time() - old['updated']
        if old.get('expanded') and age < (30 if refresh else TTL):
            return old
    except (OSError, ValueError, KeyError):
        old = None
    try:
        raw_xml = get('https://trends.google.com/trending/rss', geo=geo)
        rows = parse_feed(raw_xml,geo)
        if not rows and (not geo.startswith('IN-') or ElementTree.fromstring(raw_xml).find('channel') is None):
            raise ValueError('Empty feed')
    except (requests.RequestException, ElementTree.ParseError, ValueError, TypeError, OverflowError):
        if old:
            return dict(old, stale=True)
        return None
    if len(rows) == 10:
        try:
            rows = expand_trends(rows, geo)
        except (requests.RequestException, ValueError, TypeError, IndexError, KeyError):
            pass  # Keep the fresh RSS results if the page format changes.
    result = snapshot(rows, old, int(time.time()))
    result['expanded'] = True
    try:
        CACHE.mkdir(exist_ok=True)
        with tempfile.NamedTemporaryFile('w', dir=CACHE, delete=False) as temp:
            json.dump(result, temp)
        os.replace(temp.name, file)
    except OSError:
        pass
    return result


@research.get('/api/trends')
def trends():
    geo = region()
    language = request.args.get('script','all')
    try:
        market = regions.scope(geo,request.args.get('state',''),language)
    except ValueError as error:
        return jsonify(error=str(error)),400
    markets = SAMPLE if market == 'WORLD' else [market]
    refresh = request.args.get('refresh') == '1'
    results = list(POOL.map(lambda g: feed(g, refresh), markets))
    available = [r for r in results if r]
    if not available:
        return jsonify(error='Google Trends is unavailable. Check your connection and retry.'), 503
    items = [dict(item) for r in available for item in r['items'] if regions.matches(item['term'],language)]
    limit = 500 if request.args.get('recommend') == '1' else 25
    items = sorted(items, key=lambda i: i['volume'] or 0, reverse=True)[:limit]
    now = time.time()
    for item in items:
        item['score'] = score(item, now)
    return jsonify(items=items,
                   updated=min(r['updated'] for r in available), stale=any(r['stale'] for r in available),
                   missing=[g for g, result in zip(markets, results) if not result], markets=markets)


def suggestions(term, geo, lang, youtube):
    params = dict(client='firefox', q=term, hl=lang, oe='utf-8')
    if geo != 'WORLD':
        params['gl'] = geo
    if youtube:
        params['ds'] = 'yt'
    try:
        values = json.loads(get('https://suggestqueries.google.com/complete/search', **params))[1]
        return [v for v in values if isinstance(v, str) and v.strip()][:10]
    except (requests.RequestException, ValueError, IndexError, TypeError, KeyError):
        return None


@research.get('/api/keywords')
def keywords():
    query = request.args.get('q', '').strip()
    lang = request.args.get('lang', 'en')
    language = request.args.get('script','all')
    if language!='all' and language not in regions.SCRIPTS:
        return jsonify(error='Unsupported writing system.'),400
    if not 1 <= len(query) <= 150 or lang not in LANGS:
        return jsonify(error='Enter a keyword of up to 150 characters and a supported language.'), 400
    lookups = [POOL.submit(suggestions, query, region(), lang, yt) for yt in (False, True)]
    google, youtube = [job.result() for job in lookups]
    if google is None and youtube is None:
        return jsonify(error='Suggestion services are unavailable. Retry or import a Keyword Planner file.'), 503
    rows = [item for item in rank_keywords(google,youtube) if regions.matches(item['term'],language)]
    return jsonify(items=rows, updated=int(time.time()),
                   missing=[k for k,v in [('Google', google), ('YouTube', youtube)] if v is None])


def parse_subscribers(data):
    """Read video-level YouTube Studio exports. Never treat a summary as a video."""
    text = data.decode('utf-16' if data.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig')
    first = text.splitlines()[0] if text else ''
    delimiter = '\t' if '\t' in first else ';' if ';' in first else ','
    rows = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    fields = {field.strip().casefold(): field for field in rows.fieldnames or []}
    video = fields.get('content') or fields.get('video id')
    metric = fields.get('subscribers gained') or fields.get('subscribers')
    if not video or not metric or 'views' not in fields:
        raise ValueError()
    output = {}
    for row in rows:
        value = (row.get(video) or '').strip()
        if not re.fullmatch(r'[a-zA-Z0-9_-]{11}', value):
            continue
        try:
            count, subs = [int((row.get(f) or '').strip().replace(',', ''))
                           for f in (fields['views'], metric)]
        except ValueError:
            continue
        if count > 0:
            output[value] = {'views': count, 'subscribers': subs}
    if not output:
        raise ValueError()
    return {'videos': output, 'metric': 'gained' if 'subscribers gained' in fields else 'net'}


@research.post('/api/subscribers/import')
def subscribers():
    if 'file' not in request.files or (request.content_length or 0) > 5_000_000:
        return jsonify(error='Choose a CSV up to 5 MB.'), 400
    try:
        return jsonify(parse_subscribers(request.files['file'].read()))
    except (ValueError, csv.Error):
        return jsonify(error='Use a video-level Studio CSV with Content (video ID), Views and Subscribers or Subscribers gained. At least one video must have views.'), 400


def parse_planner(data):
    raw = data.decode('utf-16' if data.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig')
    lines = raw.splitlines()
    for i, line in enumerate(lines[:15]):
        delim = '\t' if '\t' in line else ';' if ';' in line else ','
        headers = [h.strip().lower() for h in next(csv.reader([line], delimiter=delim))]
        if 'keyword' in headers and 'avg. monthly searches' in headers:
            break
    else:
        raise ValueError()
    items = []
    for row in csv.DictReader(lines[i+1:], fieldnames=headers, delimiter=delim):
        term = (row['keyword'] or '').strip()
        amount = re.sub('[,\u00a0 ]', '', row['avg. monthly searches'] or '')
        if term and len(term) <= 150 and re.fullmatch(r'\d{1,15}(?:\.0+)?', amount):
            items.append(dict(term=term, monthly=int(float(amount)), competition=row.get('competition')))
    if not items:
        raise ValueError()
    return sorted(items, key=lambda item: -item['monthly'])


@research.post('/api/keywords/import')
def planner():
    if 'file' not in request.files or (request.content_length or 0) > 5_000_000:
        return jsonify(error='Choose a CSV up to 5 MB.'), 400
    try:
        rows = parse_planner(request.files['file'].read())
        return jsonify(items=rows[:1000], count=len(rows))
    except (ValueError, csv.Error, StopIteration):
        return jsonify(error='Use a Keyword Planner CSV with Keyword and numeric Avg. monthly searches columns.'), 400


# Trending Now reports buckets for groups of related queries. Only match
# the displayed trend name, never substitute a related search or another market.
_volume_cache = {}
_volume_locks = {(market, h): Lock() for market in REGIONS for h in (24, 168)}


def trend_buckets(market, hours):
    key = (market, hours)
    with _volume_locks[key]:
        now = int(time.time())
        cached = _volume_cache.get(key)
        if cached and now < cached[0]:
            return cached[1]
        try:
            rows = expand_trends([], market, hours)
            if not rows:
                raise ValueError('Missing trend list')
            values = {identity(row): row['volume'] for row in rows if row['volume'] > 0}
            result = (now, values)
        except (requests.RequestException, ValueError, TypeError, IndexError, KeyError):
            _volume_cache[key] = (now + 300, None)
            return None
        _volume_cache[key] = (now + TTL, result)
        return result


@research.get('/api/trend-volumes')
def trend_volumes():
    term = request.args.get('q', '').strip()
    market = request.args.get('geo', '').upper()
    if not 1 <= len(term) <= 150 or market not in REGIONS:
        return jsonify(error='Choose a search term and country.'), 400
    key = identity({'term': term})
    feeds = list(POOL.map(lambda h: trend_buckets(market, h), (24, 168)))
    return jsonify(counts={label: feed[1].get(key) for label, feed in zip(('1d','7d'), feeds) if feed},
                   updated=min((feed[0] for feed in feeds if feed), default=None),
                   missing=[label for label, feed in zip(('1d','7d'), feeds) if not feed])


@research.get('/api/interest')
def search_interest():
    term = request.args.get('q', '').strip()
    platform = request.args.get('platform', 'google')
    window = request.args.get('window', '7d')
    if not 1 <= len(term) <= 150 or platform not in ('google', 'youtube') or window not in WINDOWS:
        return jsonify(error='Choose a keyword, search service and time window.'), 400
    try:
        return jsonify(timeline(term, region(), platform, window))
    except ValueError as exc:
        if str(exc) == 'Rate limited':
            delay = retry_seconds()
            return jsonify(error=f'Google is limiting chart requests. Retry in {(delay+59)//60} min.',
                           retry_after=delay), 503, {'Retry-After': str(delay)}
        return jsonify(error='Google did not return a chart for this search.'), 503


@research.post('/api/keywords/counts')
def search_counts():
    if 'file' not in request.files or (request.content_length or 0) > 5_000_000:
        return jsonify(error='Choose a CSV up to 5 MB.'), 400
    try:
        return jsonify(items=parse_counts(request.files['file'].read()))
    except (ValueError, csv.Error):
        return jsonify(error='Use up to 5,000 unique keywords and whole-number counts. Include Keyword and at least one of 1h, 1d, 7d, 1m, 1y. Leave unavailable counts blank.'), 400


@research.post('/api/research/cache/clear')
def clear_cache():
    """Forget saved public Trends readings. Fresh copies load on the next request."""
    from engines import interest
    removed = 0
    for file in CACHE.glob('*.json'):
        try:
            file.unlink()
            removed += 1
        except OSError:
            pass
    with interest._lock:
        interest._cache.clear()
    _volume_cache.clear()
    _live.clear()
    return jsonify(removed=removed)


# Autocomplete positions are relevance signals. The aggregate does not measure
# query counts or a global search ranking.
PREFIXES = list('abcdefghijklmnopqrstuvwxyz') + ['how to', 'new', 'best', 'why', 'what is']
LANGS = ('en', 'te', 'hi', 'ta', 'es', 'fr', 'de', 'ja', 'pt', 'id', 'bn', 'ml', 'kn', 'ur', 'pa', 'or', 'gu', 'zh', 'ko')
_live = {}


def live_rank(groups, previous=()):
    """groups: [(kind, seed, [suggestions])] → ranked keyword rows."""
    rows = {}
    for kind, seed, values in groups:
        for position, term in enumerate(values or []):
            term = ' '.join(term.split())
            key = term.lower()
            if len(key) < 3 or key == seed.lower():
                continue
            row = rows.setdefault(key, dict(term=term, score=0, kinds=[], seeds=[], best=99))
            row['score'] += 10 - min(position, 9)
            row['best'] = min(row['best'], position + 1)
            if kind not in row['kinds']:
                row['kinds'].append(kind)
            if seed not in row['seeds'] and len(row['seeds']) < 3:
                row['seeds'].append(seed)
    seen = {p.lower() for p in previous}
    items = sorted(rows.values(), key=lambda r: (-r['score'], r['best'], r['term']))
    for row in items:
        row['new'] = bool(seen) and row['term'].lower() not in seen
    return items


@research.get('/api/keywords/live')
def live_keywords():
    geo, lang = region(), request.args.get('lang', 'en')
    if lang not in LANGS:
        lang = 'en'
    topics = [t.strip()[:60] for t in request.args.get('topics', '').split(',') if t.strip()][:3]
    language = request.args.get('script','all')
    try:
        market = regions.scope(geo,request.args.get('state',''),language)
    except ValueError as error:
        return jsonify(error=str(error)),400
    if language!='all':
        lang = language
    key = (market, language, lang, tuple(t.lower() for t in topics))
    cached = _live.get(key)
    if cached and time.time() - cached['updated'] < (60 if request.args.get('refresh') == '1' else TTL):
        return jsonify(cached)
    trending = []
    today = None
    if market != 'WORLD':
        today = feed(market, request.args.get('refresh')=='1')
        if market!=geo and not today:
            if cached:
                return jsonify(dict(cached,stale=True))
            return jsonify(error='State trends are unavailable. Retry or choose All states.'),503
        trending = [i['term'] for i in (today or {}).get('items', []) if regions.matches(i['term'],language)][:10]
    seeds = [('popular', p) for p in PREFIXES] + [('trending', t) for t in trending]
    seeds += [('niche', t) for t in topics] + [('niche', f'{t} {p}') for t in topics for p in ('how to', 'new', 'best', str(time.localtime().tm_year))]
    if market!=geo:
        seeds = [('trending',t) for t in trending]
    elif language!='all':
        seeds = [(kind,term) for kind,term in seeds if kind!='popular']
    if not seeds:
        return jsonify(items=[],updated=(today or {}).get('updated',int(time.time())),
                       stale=bool((today or {}).get('stale')),geo=market,trending=[],topics=[],missing=0,seeds=0)
    results = list(POOL.map(lambda s: suggestions(s[1], geo, lang, True), seeds))
    if all(r is None for r in results):
        if cached:
            return jsonify(dict(cached, stale=True))
        return jsonify(error='YouTube search suggestions are unavailable. Check your connection and retry.'), 503
    previous = [i['term'] for i in cached['items']] if cached else []
    ranked = live_rank([(k, s, r) for (k, s), r in zip(seeds, results)], previous)
    items = [row for row in ranked if regions.matches(row['term'],language)][:120]
    data = dict(items=items, updated=int(time.time()), stale=bool((today or {}).get('stale')), geo=market, trending=trending, topics=topics,
                missing=sum(r is None for r in results), seeds=len(seeds))
    if len(_live) >= 48 and key not in _live:
        _live.pop(next(iter(_live)),None)
    _live[key] = data
    return jsonify(data)
