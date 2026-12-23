import threading
import unittest
from unittest.mock import MagicMock, patch

import research
import yt_dashboard as app
from engines import channel, regions


class RegionTests(unittest.TestCase):
    def setUp(self):
        self.client=app.app.test_client()
        self.enterContext(patch.dict(research._live,{},clear=True))

    def test_real_state_keys_and_script_filters(self):
        rows=[dict(term=term,geo='IN-TG',volume=300) for term in ['తెలుగు 2026','cricket','मौसम','cricket తెలుగు']]
        with patch.object(research,'feed',return_value=dict(items=rows,stale=False,updated=10)) as feed:
            result=self.client.get('/api/trends?geo=IN&state=TG&script=te').json
            self.assertEqual([v['term'] for v in result['items']],['తెలుగు 2026','cricket తెలుగు'])
            feed.assert_called_once_with('IN-TG',False)
            self.assertEqual(len(self.client.get('/api/trends?geo=IN&state=TG&script=all').json['items']),4)
            self.assertEqual(len(self.client.get('/api/trends?geo=IN&state=TG&script=en').json['items']),1)
        self.assertTrue(regions.matches('రైలు','te'))
        self.assertFalse(regions.matches('ॐ 2026','te'))

    def test_no_unlabelled_national_fallback(self):
        with patch.object(research,'feed',return_value=None) as feed:
            for path in ('/api/trends','/api/keywords/live'):
                for query in ('geo=US&state=AP','geo=IN&state=XX','geo=IN&script=bad'):
                    self.assertEqual(self.client.get(path+'?'+query).status_code,400)
            feed.assert_not_called()
            self.assertEqual(self.client.get('/api/keywords/live?geo=IN&state=AP').status_code,503)
        with patch.object(research,'feed',return_value=dict(items=[],updated=1,stale=False)),patch.object(research,'suggestions') as suggest:
            self.assertEqual(self.client.get('/api/keywords/live?geo=IN&state=AP').json['items'],[])
            suggest.assert_not_called()

    def test_state_seeds_stay_separate(self):
        def feed(geo,_):
            return dict(items=[dict(term='వాన' if geo=='IN-TG' else 'వార్తలు')],updated=1,stale=False)
        with patch.object(research,'feed',side_effect=feed),patch.object(research,'suggestions',side_effect=lambda q,*args:[q+' ఇవాళ','sport']) as fetch:
            for state,term in [('TG','వాన'),('AP','వార్తలు')]:
                response=self.client.get('/api/keywords/live?geo=IN&state='+state+'&script=te&topics=other')
                self.assertEqual([v['term'] for v in response.json['items']],[term+' ఇవాళ'])
                fetch.assert_called_with(term,'IN','te',True)
            self.assertEqual(fetch.call_count,2)


def reading(when,ids,channel_id='me'):
    return dict(updated=when,account=dict(id=channel_id,title='Studio',views=when,subscribers=None,videos=len(ids)),
                items=[dict(video_id=i,title=i,views=when,comments=when,likes=None,visibility='public',
                            broadcast='none',processing='processed') for i in ids])


class ChannelTests(unittest.TestCase):
    def test_changes_and_backup_only_for_new_public_uploads(self):
        backup=MagicMock()
        monitor=channel.Monitor(None,backup)
        monitor.backup_channel='me'
        monitor.observe(reading(10,['a']))
        backup.assert_not_called()
        second=reading(120,['new','a','private','stream'])
        second['items'][2]['visibility']='private'
        second['items'][3]['broadcast']='live'
        monitor.observe(second)
        backup.assert_called_once_with(['new'])
        state=monitor.state()
        self.assertEqual(state['data']['change'],dict(views=110,videos=3))
        self.assertEqual(second['items'][1]['comments_change'],110)
        self.assertIn('Live now',[v['label'] for v in state['events']])
        self.assertEqual(len(state['history']),2)
        monitor.observe(reading(240,['z'],'other'))
        self.assertFalse(monitor.state()['backup'])
        self.assertEqual(len(monitor.state()['history']),1)
        self.assertEqual(monitor.state()['events'],[])
        backup.assert_called_once()

    def test_switching_accounts_discards_pending_result(self):
        started=threading.Event()
        done=threading.Event()
        def read():
            started.set()
            done.wait(3)
            return reading(50,['stale'])
        monitor=channel.Monitor(read,MagicMock())
        monitor.configure()
        self.assertTrue(started.wait(3))
        thread=monitor.thread
        monitor.configure()
        self.assertIs(thread,monitor.thread)
        monitor.configure(minutes=0)
        monitor.reset()
        done.set()
        self.assertIsNone(monitor.state()['data'])
        self.assertEqual(monitor.state()['minutes'],0)
        with self.assertRaises(ValueError):
            monitor.configure(1)
        with self.assertRaises(ValueError):
            monitor.configure(backup=True)

    def test_active_stream_and_hidden_subscribers(self):
        yt=MagicMock()
        yt.channels().list().execute.return_value={'items':[dict(id='me',snippet=dict(title='Channel'),
            statistics=dict(viewCount='0',hiddenSubscriberCount=True,subscriberCount='0',videoCount='1'),
            contentDetails=dict(relatedPlaylists=dict(uploads='playlist')))]}
        yt.liveBroadcasts().list().execute.return_value={'items':[dict(id='live')]}
        yt.playlistItems().list().execute.return_value={'items':[]}
        yt.videos().list().execute.return_value={'items':[dict(id='live',snippet=dict(title='Stream',channelId='me',
            liveBroadcastContent='live'),liveStreamingDetails=dict(concurrentViewers='45'))]}
        result=channel.read_channel(yt)
        self.assertIsNone(result['account']['subscribers'])
        self.assertEqual(result['account']['views'],0)
        self.assertEqual(result['items'][0]['concurrent'],45)
        self.assertEqual(yt.videos().list.call_args.kwargs['id'],'live')

    def test_edit_requires_explicit_confirmation_permission_and_current_owner(self):
        client=app.app.test_client()
        yt=MagicMock()
        yt.channels().list().execute.return_value={'items':[dict(id='me')]}
        original=dict(title='Old',categoryId='27',defaultLanguage='te',channelId='me')
        video=dict(id='abcdefghijk',snippet=original,etag='v1')
        yt.videos().list().execute.return_value=dict(items=[video])
        update=yt.videos().update
        update.return_value.execute.return_value=dict(id=video['id'])
        body=dict(id=video['id'],title='Updated',tags=['one'],description='New',channel='me',etag='v1')
        def send(**args):
            return client.post('/api/channel/video',json={**body,**args}).status_code
        with patch.object(app,'get_youtube_service',return_value=yt),patch.object(app,'has_scope') as permitted,patch.object(app,'monitor'),patch.object(app,'add_log'):
            permitted.return_value=False
            self.assertEqual(send(confirm=True),403)
            permitted.return_value=True
            self.assertEqual(send(),403)
            self.assertEqual(send(confirm=True,channel='other'),409)
            self.assertEqual(send(confirm=True,etag='old'),409)
            self.assertEqual(send(confirm=True,title=''),409)
            update.assert_not_called()
            self.assertEqual(send(confirm=True),200)
            update.assert_called_once()
            self.assertEqual(update.call_args.kwargs['part'],'snippet')
            self.assertEqual(update.call_args.kwargs['body']['snippet'],dict(title='Updated',
                description='New',tags=['one'],categoryId='27',defaultLanguage='te'))
            yt.videos().insert.assert_not_called()
