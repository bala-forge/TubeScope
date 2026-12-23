import io
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import yt_dashboard as app
from engines import media, shorts
from engines.pipelines import Pipelines


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(app.STATE, backup_dir=str(self.root), logs=[], busy=False))
        self.client = app.app.test_client()

    def test_review_uses_ordered_outputs_from_exact_job(self):
        self.enterContext(patch.dict(app.STATE, _outputs={}, _lanes={}))
        def download(urls, root):
            app.pipelines.current()['results'] = [{'folder':'b'}, {'state':'Failed'}, {'folder':'a'}]
            app.pipelines.failure('Download', ValueError('Unavailable'))
        def clips():
            app.pipelines.current()['clips'] = {'folders':['clip1', 'clip2']}
        first = app.pipelines.submit('download', download, ([],str(self.root)))[0]['id']
        second = app.pipelines.submit('shorts', clips, ())[0]['id']
        for _ in range(100):
            if not app.pipelines.snapshot()['busy']:
                break
            time.sleep(.02)
        status = self.client.get('/api/status').get_json()
        self.assertEqual(set(status['finished_ids']), {first, second})
        self.assertFalse(status['pending_ids'])
        result = self.client.get('/api/outputs/'+first).get_json()
        self.assertEqual(result['folders'], ['b','a'])
        self.assertEqual(result['errors'], 1)
        self.assertEqual(self.client.get('/api/outputs/'+second).get_json()['folders'], ['clip1','clip2'])
        self.assertEqual(self.client.get('/api/outputs/unknown').status_code, 404)

    def test_serial_per_lane_concurrent_across_lanes(self):
        state = dict(backup_dir=str(self.root), busy=False, logs=[])
        queues = Pipelines(state,state['logs'].append)
        release, started, uploaded = threading.Event(), threading.Event(), threading.Event()
        order = []
        def job(value):
            order.append(value)
            if value==1:
                started.set()
                release.wait(5)
                raise ValueError('Bad recording')
        def upload(folder):
            uploaded.set()
            release.wait(5)
        try:
            queues.submit('shorts',job,(1,))
            self.assertTrue(started.wait(2))
            self.assertEqual(queues.submit('shorts',job,(2,))[0]['position'],2)
            queues.submit('upload',upload,('one',))
            self.assertTrue(uploaded.wait(2))
            self.assertEqual(queues.submit('upload',upload,('one',))[1],409)
            self.assertEqual(queues.submit('download',job,([],str(self.root.parent)))[1],409)
            self.assertEqual(queues.snapshot()['jobs']['shorts']['queued'],1)
            self.assertEqual(order,[1])
            json.dumps(queues.snapshot())
        finally:
            release.set()
        for _ in range(100):
            if not queues.snapshot()['busy']:
                break
            time.sleep(.02)
        self.assertFalse(queues.snapshot()['busy'])
        self.assertEqual(order,[1,2])
        self.assertIn('Bad recording',' '.join(state['logs']))

    def test_retry_does_not_reuse_partial_stream(self):
        messages=[]
        with patch.object(media.yt_dlp,'YoutubeDL') as factory:
            dl=factory.return_value.__enter__.return_value
            def extract(url,download):
                output=self.root/('attempt-'+str(factory.call_count-1))/'source.mp4'
                output.write_bytes(b'partial' if factory.call_count==1 else b'complete')
                if factory.call_count==1:
                    raise media.yt_dlp.utils.DownloadError('HTTP Error 403: Forbidden https://test.invalid/?secret')
                dl.prepare_filename.return_value=str(output)
                return {'id':'abc'}
            dl.extract_info.side_effect=extract
            path,_=media.download('url',self.root,dict(outtmpl='source.%(ext)s'),messages.append,
                                  lambda p:self.assertEqual(p.read_bytes(),b'complete'))
            self.assertEqual(path.parent.name,'attempt-1')
            self.assertFalse((self.root/'attempt-0').exists())
            self.assertIn('403',messages[0])
            self.assertNotIn('secret',messages[0])

    def test_caption_throttle_keeps_quality_without_retrying_captions(self):
        notes = []
        with patch.object(media.yt_dlp,'YoutubeDL') as factory:
            dl = factory.return_value.__enter__.return_value
            output = self.root/'attempt-1'/'source.mp4'
            def extract(url,download):
                if factory.call_count==1:
                    (self.root/'attempt-0'/'source.en.vtt').write_text('WEBVTT')
                    raise media.yt_dlp.utils.DownloadError('Unable to download video subtitles: HTTP Error 429')
                output.write_bytes(b'video')
                dl.prepare_filename.return_value = str(output)
                return {'id':'abc'}
            dl.extract_info.side_effect = extract
            path,_ = media.download('url',self.root,dict(outtmpl='source.%(ext)s',writesubtitles=True),
                                    notes.append,lambda p:None)
            self.assertEqual(path,output)
            self.assertEqual((path.parent/'source.en.vtt').read_text(),'WEBVTT')
            initial,retry = [call.args[0] for call in factory.call_args_list]
            self.assertTrue(initial['writesubtitles'])
            self.assertFalse(retry['writesubtitles'])
            self.assertEqual(initial['format'],retry['format'])
            self.assertIn('429',notes[0])

    def test_bad_clip_does_not_stop_next_clip(self):
        def render(path,folder,data,layout,track):
            if data['position']==0:
                raise ValueError('broken first clip')
            (folder/'short.mp4').write_bytes(b'valid')
        errors=[]
        with patch.object(shorts,'inspect_media',return_value=(35,False)), \
             patch.object(shorts,'observations',return_value=([],[])),patch.object(shorts,'render',render):
            finished=list(shorts.process_source(self.root,{'path':'local'},
                dict(count=2,seconds=15,layout='fit'),lambda *a:None,lambda i,e:errors.append(i)))
        self.assertEqual(errors,[1])
        self.assertEqual(len(finished),1)
        self.assertEqual((Path(finished[0])/'short.mp4').read_bytes(),b'valid')

    def test_preparation_handles_a_blocked_source(self):
        with patch.object(shorts,'fetch_source',side_effect=ValueError('403')):
            result=list(shorts.prepared_sources(self.root,[dict(id='blocked'),dict(path='local')],lambda *a:None))
        self.assertIsInstance(result[0],ValueError)
        self.assertEqual(result[1]['path'],'local')
        self.assertFalse(list(self.root.glob('.work-*')))

    def test_upload_retries_and_keeps_going_after_failure(self):
        folders=[]
        for name in ('first','second'):
            folder=self.root/name
            folder.mkdir()
            (folder/'video.mp4').write_bytes(b'fixture')
            (folder/'video.info.json').write_text(json.dumps(dict(title=name,width=20,height=10,
                description='న'*4000,tags=['a tag '+str(i)+'x'*45 for i in range(30)])))
            folders.append(str(folder))
        with patch.object(app,'get_youtube_service') as service,patch.object(app,'ensure_youtube_ready_mp4',side_effect=lambda p,**kw:p):
            insert=service.return_value.videos().insert
            chunk=insert.return_value.next_chunk
            chunk.side_effect=[ValueError('permission denied'),(None,dict(id='success'))]
            app.batch_upload_worker(folders,'private','auto','',24)
            chunk.assert_called_with(num_retries=3)
            self.assertEqual(insert.call_count,2)
            snippet=insert.call_args.kwargs['body']['snippet']
            self.assertLessEqual(len(snippet['description'].encode()),5000)
            self.assertLessEqual(len(','.join('"'+v+'"' for v in snippet['tags'])),500)
            self.assertEqual(app.STATE['status_text'],'Uploaded 1 of 2 videos')
            self.assertIn('permission denied',' '.join(app.STATE['logs']))

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'),'requires FFmpeg')
    def test_import_and_save(self):
        def send(data):
            return self.client.post('/api/library/import?name=../example.mp4',data=io.BytesIO(data),
                                    content_type='video/mp4')
        self.assertEqual(send(b'invalid').status_code,400)
        self.assertEqual(app.scan_library(str(self.root)),[])
        path=self.root/'source.tmp'
        subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','color=size=160x90:duration=3',
                        '-f','mp4',str(path)],check=True)
        item=send(path.read_bytes()).json
        self.assertEqual(item['title'],'example')
        self.assertTrue(Path(item['video_file']).is_relative_to(self.root/'Imported'))
        self.assertNotEqual(send(path.read_bytes()).json['folder'],item['folder'])
        folder=self.root/shorts.COLLECTION/'clip'
        folder.mkdir(parents=True)
        shorts.save_metadata(folder,dict(generated_short=True))
        shutil.copy(path,folder/'short.mp4')
        with self.client.get('/api/shorts/preview',query_string=dict(save='1',folder=str(folder))) as response:
            self.assertIn('attachment',response.headers['Content-Disposition'])
            self.assertEqual(response.data,path.read_bytes())
