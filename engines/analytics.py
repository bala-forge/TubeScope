"""YouTube Analytics reporting for the consenting account only."""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo


def reporting_range(days):
    if days not in (1, 7, 28, 30, 90, 365):
        raise ValueError('Invalid reporting interval')
    end = datetime.now(ZoneInfo('America/Los_Angeles')).date() - timedelta(days=1)
    return (end - timedelta(days=days - 1)).isoformat(), end.isoformat()


def report(service, start, end, dimensions, metrics, **options):
    result = service.reports().query(ids='channel==MINE', startDate=start, endDate=end,
                                     dimensions=dimensions, metrics=metrics, **options).execute()
    headers = [h['name'] for h in result['columnHeaders']]
    return [dict(zip(headers, row)) for row in result.get('rows', [])]


def analyze(service, youtube, days, video=None):
    start, end = reporting_range(days)
    account = youtube.channels().list(part='snippet', mine=True).execute()['items'][0]
    data = dict(start=start, end=end, account={'id': account['id'], 'title': account['snippet']['title']},
                missing=[], videos=[], daily=[], sources=[], searches=[])
    common = 'views,estimatedMinutesWatched'
    if not video:
        metrics = common + ',subscribersGained,subscribersLost'
        data['daily'] = report(service, start, end, 'day', metrics, sort='day')
        data['videos'] = report(service, start, end, 'video', metrics + ',averageViewPercentage,averageViewDuration',
                                sort='-views', maxResults=200)
        ids = [r['video'] for r in data['videos']]
        snippets = {}
        for i in range(0, len(ids), 50):
            try:
                res = youtube.videos().list(part='snippet', id=','.join(ids[i:i+50])).execute()
                snippets.update({v['id']: v['snippet'] for v in res['items']})
            except Exception:
                data['missing'].append('video metadata')
                break
        for row in data['videos']:
            info = snippets.get(row['video'], {})
            row['title'] = info.get('title', row['video'])
            row['thumbnail'] = info.get('thumbnails', {}).get('medium', {}).get('url', '')
    filters = {'filters': 'video==' + video} if video else {}
    try:
        data['sources'] = report(service, start, end, 'insightTrafficSourceType', common, **filters)
    except Exception:
        data['missing'].append('traffic sources')
    try:
        search_filter = ('video==' + video + ';' if video else '') + 'insightTrafficSourceType==YT_SEARCH'
        data['searches'] = report(service, start, end, 'insightTrafficSourceDetail', common,
                                  filters=search_filter, maxResults=25, sort='-views')
    except Exception:
        data['missing'].append('search terms')
    return data
