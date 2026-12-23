"""Offline regression tests for keyword demand, analytics and the Shorts workflow."""
import io
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

import requests

import yt_dashboard as app
from engines import analytics, interest, shorts


class StudioTests(unittest.TestCase):
    def setUp(self):
        self.client = app.app.test_client()
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.enterContext(patch.dict(app.STATE, backup_dir=directory.name, busy=False, logs=[]))

    def test_counts_preserve_missing_periods_and_zero(self):
        raw = 'Keyword,1h,1d,7d,1m,1y\nబంగారం ధర,0,12,,100,"1,200"'
        response = self.client.post('/api/keywords/counts',
            data={'file': (io.BytesIO(raw.encode('utf-8-sig')), 'data.csv')})
        self.assertEqual(response.json['items'][0]['counts'], {'1h':0, '1d':12,'1m':100,'1y':1200})
        for content in (b'Keyword,1h\na,-3', b'Keyword,1h\na,1\nA,2', b'Keyword,Rank\nx,9'):
            with self.assertRaises(ValueError):
                interest.parse_counts(content)

    @patch('engines.interest._read')
    def test_trends_series_and_cache(self, read):
        self.enterContext(patch.dict(interest._cache, {}, clear=True))
        self.enterContext(patch.object(interest, '_retry_after', 0))
        read.side_effect = [{'widgets':[{'id':'TIMESERIES','request':{},'token':'test'}]},
                            {'default':{'timelineData':[{'time':'123','value':[91],'isPartial':True}]}}]
        url='/api/interest?q=music&window=1h&platform=youtube&geo=WORLD'
        series = self.client.get(url).json
        self.assertEqual(series['points'],[{'time':123,'value':91,'partial':True}])
        self.assertEqual(self.client.get(url).json,series)
        self.assertEqual(read.call_count,2)
        query=json.loads(read.call_args_list[0].args[2]['req'])
        self.assertEqual(query['property'],'youtube')
        self.assertEqual(query['comparisonItem'][0]['time'],'now 1-H')

    @patch('engines.interest._read')
    def test_rate_limit_stops_retries(self, read):
        self.enterContext(patch.object(interest,'_retry_after',0))
        response=requests.Response()
        response.status_code=429
        response.headers["Retry-After"]="900"
        read.side_effect=requests.HTTPError(response=response)
        for q in ['a','b']:
            result = self.client.get('/api/interest?q='+q)
            self.assertEqual(result.status_code,503)
            self.assertGreaterEqual(result.json['retry_after'],899)
            self.assertEqual(int(result.headers['Retry-After']),result.json['retry_after'])
        read.assert_called_once()

    @patch('yt_dashboard.GOOGLE_API_AVAILABLE',True)
    @patch('yt_dashboard.get_youtube_service')
    @patch('yt_dashboard.TOKEN_PATH',__file__)
    @patch.dict('os.environ',YOUTUBE_API_KEY='')
    def test_video_windows_and_live_filter(self, service):
        search=service.return_value.search().list
        search.return_value.execute.return_value={'items':[]}
        for period,hours in zip(interest.WINDOWS,[1,24,168,720,8760]):
            self.assertEqual(self.client.get('/api/youtube?q=a&window='+period).status_code,200)
            start=datetime.fromisoformat(search.call_args.kwargs['publishedAfter'])
            self.assertAlmostEqual((datetime.now(timezone.utc)-start).total_seconds(),3600*hours,delta=3)
        self.client.get('/api/youtube?q=a&broadcast=live')
        self.assertEqual(search.call_args.kwargs['eventType'],'live')
        self.assertNotIn('publishedAfter',search.call_args.kwargs)
        self.assertEqual(self.client.get('/api/youtube?q=x&window=2m').status_code,400)

    @patch('yt_dashboard.has_analytics',return_value=False)
    def test_consent_required(self, _):
        self.assertEqual(self.client.get('/api/analytics').status_code,401)
        self.assertEqual(self.client.get('/api/analytics?video=xxx').status_code,400)

    def test_analytics_reports(self):
        service,yt=MagicMock(),MagicMock()
        yt.channels().list().execute.return_value={'items':[{'id':'channel','snippet':{'title':'Studio'}}]}
        yt.videos().list().execute.return_value={'items':[{'id':'v','snippet':{'title':'Clouds'}}]}
        def rows(fields,values):
            return dict(columnHeaders=[{'name':name} for name in fields.split()],rows=[values])
        query=service.reports().query
        query.return_value.execute.side_effect=[
            rows('day views',['2026-02-01',500]), rows('video subscribersGained views',['v',7,500]),
            rows('insightTrafficSourceType views',['YT_SEARCH',321]),rows('insightTrafficSourceDetail views',['sky',44]),
            RuntimeError(),rows('insightTrafficSourceDetail views',['clouds',22])]
        result=analytics.analyze(service,yt,7)
        self.assertEqual(result['videos'][0]['title'],'Clouds')
        self.assertEqual(result['videos'][0]['subscribersGained'],7)
        self.assertEqual(result['searches'][0]['views'],44)
        detail=analytics.analyze(service,yt,7,'v')
        self.assertIn('traffic sources',detail['missing'])
        self.assertEqual(query.call_args.kwargs['filters'],'video==v;insightTrafficSourceType==YT_SEARCH')
        self.assertEqual(query.call_args.kwargs['ids'],'channel==MINE')

    def test_clip_boundaries(self):
        clips=shorts.choose_clips(86,30,4,[(9,11),(45,10)],[(0,9)])
        self.assertEqual(len(clips),2)
        self.assertEqual(clips[0],(9,30))
        self.assertLessEqual(sum(clips[0]),clips[1][0])
        self.assertLessEqual(sum(clips[1]),86)
        self.assertEqual(shorts.choose_clips(11,30,4,[],[]),[(0,11)])

    def test_require_permission_and_valid_original(self):
        data=dict(sources=[{'id':'1234567890a'}],layout='fit',count=1,seconds=15)
        self.assertEqual(self.client.post('/api/shorts',json=data).status_code,400)
        data.update(rights=True,sources=[dict(folder=str(self.root.parent))])
        self.assertEqual(self.client.post('/api/shorts',json=data).status_code,400)
        app.STATE['busy']=True
        data.update(sources=[dict(id='1234567890a')])
        self.assertEqual(self.client.post('/api/shorts',json=data).status_code,409)

    def clip(self, i):
        folder=self.root/shorts.COLLECTION/str(i)
        folder.mkdir(parents=True)
        (folder/'short.mp4').write_bytes(b'fixture')
        meta=shorts.metadata('Film','River',['river','Nature'],i,2,10,30,'1234567890a',
                             [dict(start_time=0,end_time=18,title='Waterfall')])
        self.assertIn('Waterfall',meta['title'])
        self.assertEqual(meta['tags'],['River','Nature','Shorts'])
        shorts.save_metadata(folder,meta)
        return str(folder)

    def test_preview_edit_and_scope(self):
        folder=self.clip(1)
        url='/api/shorts/preview'
        self.assertEqual(self.client.get(url,query_string={'folder':str(self.root)}).status_code,404)
        with self.client.get(url,query_string={'folder':folder},headers={'Range':'bytes=0-2'}) as r:
            self.assertEqual(r.status_code,206)
            self.assertEqual(r.data,b'fix')
        result=self.client.post('/api/shorts/metadata',json={'folder':folder,'title':'Edited','tags':'River, Shorts'})
        self.assertEqual(result.json['title'],'Edited')
        self.assertEqual(app.scan_library(str(self.root))[0]['tags'],'River, Shorts')

    @patch('yt_dashboard.ensure_youtube_ready_mp4',side_effect=lambda path,**kw:path)
    @patch('yt_dashboard.MediaFileUpload')
    @patch('yt_dashboard.get_youtube_service')
    def test_scheduled_clips_use_distinct_metadata_and_ids(self, service, media, _):
        folders=[self.clip(1),self.clip(2)]
        insert=service.return_value.videos().insert
        insert.return_value.next_chunk.side_effect=[(None,{'id':'one'}),(None,{'id':'two'})]
        app.batch_upload_worker(folders,'public','short','2099-01-02T18:00:00+05:30',6,
                                dict(category='27',audience='general',notify=False))
        self.assertEqual(app.STATE['status_text'],'Uploaded 2 of 2 videos')
        for i,(folder,hour) in enumerate(zip(folders,[12,18])):
            body=insert.call_args_list[i].kwargs['body']
            self.assertEqual(body['status'],dict(privacyStatus='private',publishAt=f'2099-01-02T{hour}:30:00Z',
                                                  selfDeclaredMadeForKids=False))
            self.assertFalse(insert.call_args_list[i].kwargs['notifySubscribers'])
            self.assertEqual(body['snippet']['categoryId'],'27')
            self.assertIn('Part '+str(i+1),body['snippet']['title'])
            self.assertIn('#Shorts',body['snippet']['description'])
            self.assertEqual(app.load_folder_metadata(folder)['uploaded_id'],['one','two'][i])

class TrendVolumeTests(unittest.TestCase):
    def test_periods_and_exact_match(self):
        import research
        with patch.dict(research._volume_cache, {}, clear=True), patch('research.expand_trends') as fetch:
            fetch.side_effect=lambda rows,geo,hours: [{'term':'New song','volume':2000 if hours==24 else 10000}]
            client=app.app.test_client()
            self.assertEqual(client.get('/api/trend-volumes?q=new+song&geo=IN').json['counts'], {'1d':2000,'7d':10000})
            self.assertEqual(client.get('/api/trend-volumes?q=song&geo=IN').json['counts'], {'1d':None,'7d':None})
            self.assertEqual(fetch.call_count,2)
            self.assertEqual(client.get('/api/trend-volumes?q=song&geo=WORLD').status_code,400)
