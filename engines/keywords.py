"""Merge public autocomplete positions into a relevance score."""
import unicodedata


def rank_keywords(google, youtube):
    combined = {}
    for label, values in [('google', google), ('youtube', youtube)]:
        for pos, phrase in enumerate(values or [], 1):
            key = ' '.join(unicodedata.normalize('NFKC', phrase).casefold().split())
            row = combined.setdefault(key, dict(term=phrase))
            row.setdefault(label, pos)
    for row in combined.values():
        ranks = [row[k] for k in ('google', 'youtube') if k in row]
        row['score'] = 60 - 5 * (min(ranks) - 1)
        if len(ranks) == 2:
            row['score'] += 40 - 3 * (max(ranks) - 1)
    return sorted(combined.values(), key=lambda row: row['score'], reverse=True)
