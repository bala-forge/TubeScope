import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch
from engines import roi
import yt_dashboard as app


class ChannelTests(unittest.TestCase):
    def test_add_and_check_destination(self):
        key='UC'+'A'*22
        with tempfile.TemporaryDirectory() as root, patch.object(app,'UPLOAD_ACCOUNTS',Path(root)), \
             patch.object(app,'InstalledAppFlow') as flow, patch.object(app,'build') as build, \
             patch.object(app,'Credentials') as auth, patch.object(app,'add_log'):
            creds=flow.from_client_secrets_file.return_value.run_local_server.return_value
            creds.granted_scopes=app.SCOPES
            creds.to_json.return_value='{}'
            yt=build.return_value
            owner={'id':key,'snippet':{'title':'Second'}}
            yt.channels().list().execute.return_value={'items':[owner]}
            client=app.app.test_client()
            path='/api/upload_accounts'
            self.assertEqual(client.post(path,json={'action':'add'}).status_code,200)
            self.assertEqual(client.get(path).json,{'accounts':{key:'Second'}})
            self.assertEqual(client.post(path,json={'action':'add','desktop':{}}).status_code,400)
            flow.from_client_config.return_value.run_local_server.return_value=creds
            config=dict(client_id='test.apps.googleusercontent.com',client_secret='test',token_uri='https://invalid.example')
            self.assertEqual(client.post(path,json={'action':'add','desktop':config}).status_code,200)
            self.assertEqual(flow.from_client_config.call_args.args[0]['installed']['token_uri'],
                             'https://oauth2.googleapis.com/token')
            flow.from_client_secrets_file.assert_called_once()
            self.assertIs(app.upload_service({'destination':key}),yt)
            owner['id']='other'
            with self.assertRaises(ValueError):
                app.upload_service({'destination':key})
            self.assertEqual(client.post(path,json={'action':'remove','id':key}).status_code,200)
            self.assertEqual(client.get(path).json['accounts'],{})

    def test_same_tab(self):
        client=app.app.test_client()
        config=dict(client_id='test.apps.googleusercontent.com',client_secret='test')
        with patch.object(app,'InstalledAppFlow') as factory,patch.object(app,'save_destination') as save:
            flow=factory.from_client_config.return_value
            flow.authorization_url.return_value=('https://accounts.google.com/','one-time')
            save.return_value={'channel':'Verified'}
            result=client.post('/api/upload_accounts',json=dict(action='add',desktop=config,redirect=True))
            self.assertEqual(result.status_code,200)
            body=dict(state='one-time',code='test')
            self.assertEqual(app.app.test_client().post('/api/upload_signin',json=body).status_code,400)
            self.assertEqual(client.post('/api/upload_signin',json=body).json['channel'],'Verified')
            self.assertEqual(client.post('/api/upload_signin',json=body).status_code,400)
            flow.fetch_token.assert_called_once_with(code='test',timeout=30)

    def test_limit_stops_batch(self):
        row={}
        with patch.object(app.pipelines,'current',return_value=row),patch.object(app,'add_log'), \
             patch.object(app,'upload_service'),patch.object(app,'upload_one_video',side_effect=Exception('uploadLimitExceeded')) as send:
            app.batch_upload_worker(['a','b'],'public','short','',0,{},[dict(title='T',tags='',description='')]*2)
            self.assertEqual(send.call_count,1)
            self.assertEqual(row['results'][1]['state'],'Not sent')

    def test_notifications(self):
        self.assertEqual(roi.lookup('https://www.youtube.com/@abc/shorts'),{'forHandle':'abc'})
        with tempfile.TemporaryDirectory() as root:
            key='UC'+'B'*22
            w=roi.Watchlist(Path(root)/'watch',None)
            w.channels[key]={'items':[]}
            w.markers[key]={}
            for i in (1,2):
                v=dict(video_id=str(i),published_at=i,broadcast='none',views=10)
                w.accept({key:dict(title='Channel',updated=i,items=[v])},{})
            self.assertEqual(w.markers[key]['unread'],['2'])

class RemovalTests(unittest.TestCase):
    def test_stop_requires_password(self):
        from werkzeug.security import generate_password_hash
        with tempfile.TemporaryDirectory() as root,patch.object(app,'APP_DIR',root),patch.object(app,'watchlist') as watch:
            watch.state.return_value={'channels':[]}
            client=app.app.test_client()
            data={'action':'remove','id':'UC'+'A'*22}
            self.assertEqual(client.post('/api/roi',json=data).status_code,403)
            (Path(root)/'.roi-removal.hash').write_text(generate_password_hash('local-test'))
            for password in ('',None,'wrong'):
                self.assertEqual(client.post('/api/roi',json=dict(data,password=password)).status_code,403)
            watch.change.assert_not_called()
            self.assertEqual(client.post('/api/roi',json=dict(data,password='local-test')).status_code,200)
            watch.change.assert_called_once()

class AutoTests(unittest.TestCase):
    def test_first_scan_duplicates_and_stop(self):
        with tempfile.TemporaryDirectory() as root:
            key='UC'+'C'*22
            w=roi.Watchlist(Path(root)/'watch',None)
            w.channels[key]={'items':[]}
            w.markers[key]={}
            w.auto_since=3
            w.on_new=MagicMock()
            for i in (1,2,3,3,4):
                if i==4:
                    w.auto_since=0
                v=dict(video_id=str(i),published_at=i,broadcast='none',views=0)
                w.accept({key:dict(title='Test',updated=i,items=[v])},{})
            w.on_new.assert_called_once_with(key,'3',3)

    def test_publication_needs_configured_channel(self):
        with patch.object(app,'AUTO_CHANNEL_ID',''),patch.object(app,'roi_job') as job:
            with self.assertRaisesRegex(ValueError,'tubescope.config.json'):
                app.roi_publish(('src','abc',1))
            job.assert_not_called()

    def test_auto_channel_config(self):
        self.assertEqual(app.auto_upload_channel({}),('',''))
        self.assertEqual(app.auto_upload_channel({'auto_upload_channel':{'id':'bad','name':'X'}}),('',''))
        self.assertEqual(app.auto_upload_channel({'auto_upload_channel':{'id':'UC'+'a'*22,'name':' Mine '}}),('UC'+'a'*22,'Mine'))

    def test_publication_and_license(self):
        yt=MagicMock()
        item=dict(id='abc',snippet=dict(channelId='src',channelTitle='Creator',title='Headline',
            publishedAt='2026-12-21T00:00:00Z',liveBroadcastContent='none'),
            status=dict(license='youtube',privacyStatus='public',uploadStatus='processed'))
        yt.videos.return_value.list.return_value.execute.return_value={'items':[item]}
        with patch.object(app,'AUTO_CHANNEL_ID','UC'+'d'*22),patch.object(app,'AUTO_CHANNEL_NAME','MyBrand'),\
                patch.object(app,'watchlist') as w,patch.object(app,'roi_service',return_value=yt),patch.object(app,'roi_job') as job,patch.object(app.shorts,'reserve'),patch.object(app,'scan_library',return_value=[]),patch.object(app,'load_folder_metadata',return_value=dict(video_id='abc',media_type='short',file_signature='sig')):
            w.channels={'src':{}}
            w.auto_since=1
            with self.assertRaises(ValueError):
                app.roi_publish(('src','abc',1))
            job.assert_not_called()
            item['status']['license']='creativeCommon'
            job.side_effect=[dict(folders=['path']),dict(uploaded=['id'])]
            app.roi_publish(('src','abc',1))
            args=job.call_args.args[2]
            self.assertEqual(args[1],'public')
            self.assertEqual(args[-2]['destination'],'UC'+'d'*22)
            self.assertIn('Creator',args[-1][0]['description'])
            self.assertIn('MyBrand',args[-1][0]['title'])
            w.auto_since=0
            with self.assertRaises(ValueError):
                app.roi_source(yt,('src','abc',1))
