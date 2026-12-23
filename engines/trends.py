"""Score public Google Trends entries and compare successive market snapshots."""
import math
import unicodedata


def identity(item):
    return ' '.join(unicodedata.normalize('NFKC', item['term']).casefold().split())


def score(item, now):
    """At most 70 points for traffic and 30 for a start within the last day."""
    volume = max(1, item.get('volume') or 0)
    started = item.get('started')
    age = max(0, now - started) if started else 86400
    return round(min(70, 70 * math.log10(volume) / 6) + 30 * max(0, 1 - age / 86400))


def snapshot(rows, previous, now):
    # Keep a single prior public observation for this country. Repeated manual
    # refreshes must not reset the reference time or compound estimated changes.
    result = dict(items=rows, updated=now, stale=False)
    if not previous:
        return result
    reference = previous if now - previous['updated'] >= 300 else previous.get('reference')
    if not reference or not 300 <= now - reference['updated'] <= 86400:
        return result
    reference_rows = [
        {k: row.get(k) for k in ('term', 'started', 'volume')} for row in reference['items']
    ]
    result['reference'] = {'updated': reference['updated'], 'items': reference_rows}
    old = {identity(row): row for row in reference_rows}
    for item in rows:
        prior = old.get(identity(item))
        if not prior or prior['volume'] is None or item['volume'] is None:
            continue
        # Never compare different occurrences of a recurring search.
        if not item.get('started') or item['started'] != prior['started']:
            continue
        item.update(previous_volume=prior['volume'], previous_at=reference['updated'])
    return result
