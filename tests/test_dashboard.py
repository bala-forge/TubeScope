"""Offline integration tests. No network, uploads or real login required."""
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock

import requests

import research
import yt_dashboard as studio


FEED = """<rss xmlns:ht="https://trends.google.com/trending/rss"><channel>
<item><title>sample</title><ht:approx_traffic>20,000+</ht:approx_traffic>
<pubDate>Fri, 18 Dec 2026 08:00:00 +0530</pubDate>
<ht:news_item><ht:news_item_url>javascript:alert(1)</ht:news_item_url></ht:news_item>
<ht:news_item><ht:news_item_url>https://example.com/article</ht:news_item_url>
<ht:news_item_source>Example</ht:news_item_source></ht:news_item></item>
<item><title>other</title><ht:approx_traffic>1.5M+</ht:approx_traffic></item></channel></rss>"""


class ResearchTests(unittest.TestCase):
    def setUp(self):
        self.client = studio.app.test_client()
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        cache = patch.object(research, 'CACHE', self.root / 'cache')
        cache.start()
        self.addCleanup(cache.stop)
        local_state = patch.dict(studio.STATE, backup_dir=temp.name, busy=False)
        local_state.start()
        self.addCleanup(local_state.stop)

    def test_api_key_from_config_or_environment(self):
        with patch.dict(studio.CONFIG, youtube_api_key=' AIzaFromFile '), patch.dict('os.environ', {}, clear=False):
            os.environ.pop('YOUTUBE_API_KEY', None)
            self.assertEqual(studio.youtube_api_key(), 'AIzaFromFile')
            with patch.dict('os.environ', YOUTUBE_API_KEY='AIzaFromEnv'):
                self.assertEqual(studio.youtube_api_key(), 'AIzaFromEnv')
            with patch.dict('os.environ', YOUTUBE_API_KEY=''):
                self.assertEqual(studio.youtube_api_key(), '')

    def test_trending_without_login_uses_api_key(self):
        missing = str(self.root / 'no-token.json')
        with patch.object(studio, 'TOKEN_PATH', missing), patch.object(studio, 'GOOGLE_API_AVAILABLE', True), \
                patch.dict('os.environ', YOUTUBE_API_KEY=''):
            response = self.client.get('/api/youtube?geo=IN&q=')
            self.assertEqual(response.status_code, 401)
            self.assertIn('API key', response.json['error'])
            self.assertIn('Connect YouTube in Settings to see your own channel',
                          self.client.get('/api/youtube?mine=1').json['error'])
        with patch.object(studio, 'TOKEN_PATH', missing), patch.object(studio, 'GOOGLE_API_AVAILABLE', True), \
                patch.dict('os.environ', YOUTUBE_API_KEY='AIzaTest'), patch.object(studio, 'build') as build:
            build.return_value.videos.return_value.list.return_value.execute.return_value = {'items': []}
            self.client.get('/api/youtube?geo=IN&q=')
            self.assertEqual(build.call_args.kwargs.get('developerKey'), 'AIzaTest')
            self.assertTrue(self.client.get('/api/overview').json['has_api_key'])

    def test_connect_without_key_file_explains_next_step(self):
        with patch.object(studio, 'TOKEN_PATH', str(self.root / 'no-token.json')), \
                patch.object(studio, 'CLIENT_SECRETS_PATH', str(self.root / 'no-client.json')), \
                patch.object(studio, 'get_youtube_service') as service:
            response = self.client.post('/api/connect')
        self.assertEqual(response.status_code, 400)
        self.assertIn('Save client', response.json['error'])
        service.assert_not_called()

    @patch('research.get', return_value=FEED.encode())
    def test_feed_cache_and_offline(self, fetch):
        response = self.client.get('/api/trends?geo=IN')
        self.assertEqual(response.status_code, 200)
        high, low = response.json['items']
        self.assertEqual(high['volume'], 1_500_000)
        self.assertEqual(low['volume'], 20_000)
        self.assertEqual(len(low['stories']), 1)
        self.assertTrue(0 <= low['score'] <= 100)
        self.client.get('/api/trends?geo=IN')
        fetch.assert_called_once()
        fetch.side_effect = requests.Timeout()
        with patch('research.time.time', return_value=response.json['updated'] + 750):
            self.assertTrue(self.client.get('/api/trends?geo=IN').json['stale'])
            self.assertEqual(self.client.get('/api/trends?geo=GB').status_code, 503)

    @patch('research.get')
    def test_worldwide_partial(self, fetch):
        def by_country(url, geo):
            if geo == 'IN':
                return FEED.encode()
            raise requests.Timeout()
        fetch.side_effect = by_country
        result = self.client.get('/api/trends?geo=WORLD').json
        self.assertEqual(len(result['missing']), len(research.SAMPLE)-1)
        self.assertEqual({item['geo'] for item in result['items']}, {'IN'})

    def test_combined_rank(self):
        data = research.rank_keywords(['x', 'Gold rate', 'GOLD RATE'], ['gold rate', 'y'])
        self.assertEqual(len(data), 3)
        self.assertEqual(data[0], {'term': 'Gold rate', 'google': 2, 'youtube': 1, 'score': 97})
        self.assertTrue(all('volume' not in row for row in data))

    def test_partial_suggestions(self):
        def suggest(term, geo, lang, youtube):
            return ['బంగారం ధర'] if youtube else None
        with patch('research.suggestions', side_effect=suggest):
            data = self.client.get('/api/keywords?q=gold&lang=te').json
            self.assertEqual(data['missing'], ['Google'])
            self.assertEqual(data['items'][0]['youtube'], 1)
        self.assertEqual(self.client.get('/api/keywords?q=').status_code, 400)

    def test_planner(self):
        raw = 'Report\nKeyword\tAvg. monthly searches\tCompetition\na\t50\tLow\nb\t4,500\tHigh\nc\t1K – 10K\tLow'
        response = self.client.post('/api/keywords/import', data={'file': (io.BytesIO(raw.encode('utf-16')), 'data.csv')})
        self.assertEqual(response.json['count'], 2)
        self.assertEqual(response.json['items'][0]['monthly'], 4500)
        with self.assertRaises(ValueError):
            research.parse_planner(b'Keyword,Views\ntest,1')

    def test_library_and_thumbnail_scope(self):
        folder = self.root / 'test'
        folder.mkdir()
        (folder / 'short.mp4').touch()
        (folder / 'thumb.jpg').write_bytes(b'jpeg')
        meta = {'title':'test', 'width':720, 'height':1280, 'channel':'Example', 'view_count':123,
                'like_count':5, 'upload_date':'20261101', 'duration_string':'15'}
        (folder / 'video.info.json').write_text(json.dumps(meta))
        item = self.client.get('/api/library').json[0]
        self.assertEqual((item['media_type'],item['views'],item['channel']), ('short',123,'Example'))
        with self.client.get('/api/thumb',query_string={'path':item['thumbnail_file']}) as response:
            self.assertEqual(response.data, b'jpeg')
        self.assertEqual(self.client.get('/api/thumb',query_string={'path':str(folder/'video.info.json')}).status_code,404)
        (folder / 'video.info.json').write_text('invalid')
        with patch.object(studio, 'probe_video_info', return_value={'width':0,'height':0}):
            self.assertIsNone(self.client.get('/api/library').json[0].get('views'))

    def test_library_switch_requires_post(self):
        other = self.root / 'other'
        (other / 'clip').mkdir(parents=True)
        (other / 'clip' / 'video.mp4').touch()
        with patch.object(studio, 'probe_video_info', return_value={'width':0,'height':0}):
            self.client.get('/api/library', query_string={'dir': str(other)})
            self.assertEqual(studio.STATE['backup_dir'], str(self.root))
            self.assertEqual(self.client.post('/api/library', json={'dir': str(self.root/'missing')}).status_code, 400)
            items = self.client.post('/api/library', json={'dir': str(other)}).json
        self.assertEqual(studio.STATE['backup_dir'], os.path.realpath(other))
        self.assertEqual(items[0]['folder_name'], 'clip')

    def test_uploads_stay_inside_library(self):
        outside = tempfile.TemporaryDirectory()
        self.addCleanup(outside.cleanup)
        inside = self.root / 'inside'
        inside.mkdir()
        with patch('yt_dashboard.threading.Thread') as thread:
            for path, body in [('/api/upload', dict(title='demo', folder=outside.name)),
                               ('/api/upload', dict(title='demo', folder=str(inside / '..' / '..'))),
                               ('/api/upload_batch', dict(folders=[str(inside), outside.name])),
                               ('/api/upload_batch', dict(folders=[str(inside), str(inside) + '/']))]:
                self.assertEqual(self.client.post(path, json=body).status_code, 400, body)
            thread.assert_not_called()
            self.assertEqual(self.client.post('/api/upload_batch', json=dict(folders=[str(inside)])).status_code, 200)
            self.assertEqual(thread.call_args.kwargs['args'][0], [os.path.realpath(inside)])

    def test_chapters_loaded_for_shorts(self):
        folder = self.root / 'film'
        folder.mkdir()
        (folder / 'film.mp4').touch()
        chapters = [{'start_time': 0, 'end_time': 30, 'title': 'Intro'}]
        (folder / 'film.info.json').write_text(json.dumps({'title': 'Film', 'width': 1920, 'height': 1080,
                                                           'chapters': chapters}))
        self.assertNotIn('chapters', studio.load_folder_metadata(str(folder)))
        self.assertEqual(studio.load_folder_metadata(str(folder), include_chapters=True)['chapters'], chapters)
        with patch('yt_dashboard.start_job', return_value=('', 200)) as job:
            body = dict(sources=[{'folder': str(folder)}], rights=True, count=1, seconds=15, layout='fit')
            self.assertEqual(self.client.post('/api/shorts', json=body).status_code, 200)
        self.assertEqual(job.call_args.args[2][1][0]['chapters'], chapters)

    def test_conversion_timeout_removes_partial_file(self):
        source = self.root / 'source.mkv'
        source.touch()
        ready = self.root / 'source_youtube_ready.mp4'
        def stall(cmd, **kwargs):
            ready.write_bytes(b'partial')
            raise studio.subprocess.TimeoutExpired(cmd, kwargs['timeout'])
        with patch.object(studio, 'probe_video_info', return_value={'codec':'vp9','width':1920,'height':1080}), \
                patch('yt_dashboard.subprocess.run', side_effect=stall):
            with self.assertRaisesRegex(RuntimeError, 'longer than'):
                studio.ensure_youtube_ready_mp4(str(source))
        self.assertFalse(ready.exists())

    def test_permanent_media_delete(self):
        clip=self.root/'clip'
        clip.mkdir()
        for name in ('record.mp4','record.jpg','record.en.vtt','metadata.txt'):
            (clip/name).touch()
        link=self.root/'alias'
        link.symlink_to(clip)
        def remove(path,confirm=True):
            return self.client.post('/api/delete_media',json=dict(folders=[str(path)],permanent=confirm))
        for bad in (link,self.root):
            self.assertEqual(remove(bad).status_code,400)
        self.assertEqual(remove(clip,False).status_code,400)
        with patch.dict(studio.STATE,busy=True):
            self.assertEqual(remove(clip).status_code,409)
        extra=clip/'notes.txt'
        extra.touch()
        self.assertEqual(remove(clip).status_code,400)
        extra.unlink()
        self.assertTrue((clip/'record.mp4').exists())
        with patch.object(studio,'move_to_trash') as trash:
            self.assertEqual(remove(clip).status_code,200)
            trash.assert_not_called()
        self.assertFalse(clip.exists())

    def test_trash_only_moves_library_video_folders(self):
        video = self.root / 'Channel' / 'clip'
        video.mkdir(parents=True)
        (video / 'clip.mp4').touch()
        parent = self.root / 'Parent'
        (parent / 'inner').mkdir(parents=True)
        (parent / 'own.mp4').touch()
        (parent / 'inner' / 'nested.mp4').touch()
        empty = self.root / 'notes'
        empty.mkdir()
        outside = tempfile.TemporaryDirectory()
        self.addCleanup(outside.cleanup)
        (Path(outside.name) / 'x.mp4').touch()
        link = self.root / 'link'
        link.symlink_to(video)
        with patch.object(studio, 'move_to_trash') as trash:
            for folders in [[str(self.root)], [outside.name], [str(empty)], [str(parent)], [str(link)],
                            [str(video / '..' / '..' / '..')], 'x', []]:
                self.assertEqual(self.client.post('/api/trash', json={'folders': folders}).status_code, 400, folders)
            trash.assert_not_called()
            with patch.dict(studio.STATE, busy=True):
                self.assertEqual(self.client.post('/api/trash', json={'folders': [str(video)]}).status_code, 409)
            trash.assert_not_called()
            result = self.client.post('/api/trash', json={'folders': [str(video), str(video) + '/']}).json
        trash.assert_called_once_with(os.path.realpath(video))
        self.assertEqual(result, {'trashed': [os.path.realpath(video)], 'failed': []})

    def test_trash_failure_and_log_clear(self):
        video = self.root / 'clip'
        video.mkdir()
        (video / 'clip.mp4').touch()
        with patch.object(studio, 'move_to_trash', side_effect=OSError('no trash')):
            self.assertEqual(self.client.post('/api/trash', json={'folders': [str(video)]}).status_code, 500)
        self.assertTrue(video.exists())
        self.assertTrue(any('no trash' in line for line in studio.STATE['logs']))
        self.assertTrue(self.client.post('/api/activity/clear', json={}).json['ok'])
        self.assertEqual(studio.STATE['logs'], ['[SYSTEM] Activity log cleared.'])

    def test_research_cache_clear(self):
        cache = self.root / 'cache'
        cache.mkdir()
        (cache / 'IN.json').write_text('{}')
        (cache / 'US.json').write_text('{}')
        self.assertEqual(self.client.post('/api/research/cache/clear', json={}).json['removed'], 2)
        self.assertEqual(list(cache.glob('*.json')), [])

    def test_live_keywords_rank_and_new(self):
        import research
        groups = [('popular', 'a', ['Avengers Doomsday', 'a for apple']),
                  ('popular', 'd', ['avengers  doomsday', 'dance']),
                  ('trending', 'ipl', ['ipl live', 'ipl'])]
        rows = research.live_rank(groups, previous=['dance'])
        self.assertEqual(rows[0]['term'], 'Avengers Doomsday')
        self.assertEqual(rows[0]['score'], 20)
        self.assertNotIn('ipl', [r['term'] for r in rows])
        self.assertEqual({r['term']: r['new'] for r in rows}['dance'], False)
        self.assertTrue({r['term']: r['new'] for r in rows}['ipl live'])
        self.assertEqual({r['term']: r['kinds'] for r in rows}['ipl live'], ['trending'])
        with patch.object(research, 'suggestions', return_value=None), patch.object(research, 'feed', return_value=None):
            research._live.clear()
            self.assertEqual(self.client.get('/api/keywords/live?geo=IN').status_code, 503)
        with patch.object(research, 'suggestions', side_effect=lambda q, *a: [q + ' song']), \
                patch.object(research, 'feed', return_value={'items': [{'term': 'ipl'}]}):
            research._live.clear()
            data = self.client.get('/api/keywords/live?geo=IN&lang=xx&topics=gold,,x').json
        self.assertIn('ipl song', [r['term'] for r in data['items']])
        self.assertEqual(data['topics'], ['gold', 'x'])

    def test_rejects_external_control(self):
        response = self.client.get('/api/status', headers={'Origin':'https://example.org'})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.client.get('/', headers={'Host':'example.org'}).status_code, 400)
        self.assertEqual(self.client.post('/api/channel_videos',json={'url':'https://notyoutube.com/a'}).status_code,400)

    def test_schedule_and_review(self):
        self.assertEqual(studio.parse_local_schedule_to_utc_iso('2030-05-01T09:30:00+05:30'), '2030-05-01T04:00:00Z')
        with patch('yt_dashboard.threading.Thread') as thread:
            body = dict(title='demo', folder=str(self.root), schedule_at='2001-01-01T00:00')
            self.assertEqual(self.client.post('/api/upload',json=body).status_code,400)
            thread.assert_not_called()
            body['schedule_at']='2099-01-01T00:00:00Z'
            self.assertEqual(self.client.post('/api/upload',json=body).status_code,200)
            thread.return_value.start.assert_called_once()

    @patch('yt_dashboard.GOOGLE_API_AVAILABLE', True)
    @patch('yt_dashboard.get_youtube_service')
    def test_youtube_chart_and_search(self, service):
        with patch('yt_dashboard.TOKEN_PATH', str(self.root / 'dummy')), patch.dict('os.environ', YOUTUBE_API_KEY=''):
            (self.root / 'dummy').touch()
            yt = MagicMock()
            service.return_value = yt
            yt.search().list.return_value.execute.return_value = {'items':[{'id':{'videoId':'demo'}}]}
            yt.videos().list.return_value.execute.return_value = {'items':[
                {'id':'demo','statistics':{'viewCount':'1500'},
                 'snippet':{'publishedAt':'2026-01-01T00:00:00Z','title':'Hello','channelTitle':'test',
                            'thumbnails':{'default':{'url':'https://example.org/image'}}}}]}
            for path in ('/api/youtube?geo=IN','/api/youtube?q=abc'):
                result = self.client.get(path).json['items'][0]
                self.assertEqual(result['views'],1500)
                self.assertIsNone(result['likes'])
            self.assertEqual(yt.videos().list.call_args.kwargs['id'], 'demo')
            yt.videos().insert.assert_not_called()


if __name__ == '__main__':
    unittest.main()
