"""Local checks for the archive → clip → upload workflow."""
from datetime import datetime, timezone
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import cv2
import numpy as np

import yt_dashboard as dashboard
from engines import archive, shorts, tracking


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(dashboard.STATE, backup_dir=str(self.root), logs=[],busy=False))
        self.client = dashboard.app.test_client()

    def test_link_validation_and_deduplication(self):
        url = 'https://youtu.be/ABCdef00001'
        with patch.object(dashboard,'start_job',return_value=('',200)) as start:
            def send(links):
                return self.client.post('/api/download_selected',json={'urls':links}).status_code
            self.assertEqual(send([url,'https://youtube.com/shorts/ABCdef00001?t=3']),200)
            self.assertEqual(start.call_args.args[2][0],['https://www.youtube.com/watch?v=ABCdef00001'])
            for bad in ['https://youtube.com/@test','https://example.com/watch?v=ABCdef00001',123]:
                self.assertEqual(send([url,bad]),400)
            start.assert_called_once()

    def test_archive_without_raw_json_keeps_details_and_reuses_only_complete_items(self):
        def download(url,work,options,notice,verify):
            folder=work/'stage'/'Channel'/'Video [ABCdef00001]'
            folder.mkdir(parents=True)
            path=folder/'video.mp4'
            path.write_bytes(b'video')
            return path,dict(id='ABCdef00001',title='Travel',view_count=0,tags=['Telugu','Travel'],
                             description='First line\nSecond line',height=90,width=160, url='sensitive',
                             chapters=[dict(start_time=0,end_time=6,title='Start')])
        args=(['https://youtu.be/ABCdef00001'],str(self.root),False,False,False,False)
        with patch.object(dashboard.media,'download',side_effect=download) as fetch:
            dashboard.download_selected_worker(*args)
            item,=dashboard.scan_library(str(self.root))
            folder=Path(item['folder'])
            self.assertEqual(set(p.name for p in folder.iterdir()),
                {'archive.json','metadata.txt','tags.txt','description.txt','video.mp4'})
            self.assertEqual((folder/'description.txt').read_text(),item['description'])
            self.assertNotIn('sensitive',(folder/'archive.json').read_text())
            self.assertEqual(item['tags'],'Telugu, Travel')
            self.assertEqual(item['views'],0)
            self.assertIsNone(item['likes'])
            self.assertEqual(dashboard.load_folder_metadata(str(folder),True)['chapters'][0]['title'],'Start')
            self.assertEqual(dashboard.deletable_folder(str(folder)),str(folder))
            with patch.object(shorts,'inspect_media',return_value=(6,True)):
                dashboard.download_selected_worker(*args)
                self.assertEqual(dashboard.STATE['results'][0]['state'],'In library')
                fetch.assert_called_once()
            with patch.object(shorts,'inspect_media',side_effect=ValueError('truncated')):
                dashboard.download_selected_worker(*args)
                self.assertEqual(fetch.call_count,2)
            self.assertFalse(list(self.root.glob('.work-*')))

    def test_batch_details_order_receipts_and_retry(self):
        folders=[]
        for name in ['First','Second','Third']:
            folder=self.root/name
            folder.mkdir()
            (folder/'video.mp4').write_bytes(b'video')
            (folder/'video.info.json').write_text(json.dumps(dict(title=name,width=320,height=180)))
            folders.append(str(folder))
        details=[dict(folder=f,title='Edited '+Path(f).name,description='Description',tags='tag',format='video')
                 for f in folders]
        with patch.object(dashboard,'start_job',return_value=('',200)):
            for rows,status in [(details,200),(details[::-1],400),(details[:-1],400)]:
                result=self.client.post('/api/upload_batch',json=dict(folders=folders,details=rows))
                self.assertEqual(result.status_code,status)
        with patch.object(dashboard,'get_youtube_service') as service, \
             patch.object(dashboard,'ensure_youtube_ready_mp4',side_effect=lambda p,**kw:p):
            insert=service.return_value.videos().insert
            insert.return_value.next_chunk.side_effect=[(None,{'id':'first'}),ValueError('failure'),(None,{'id':'third'})]
            dashboard.batch_upload_worker(folders,'private','auto','',24,details=details)
            self.assertEqual([call.kwargs['body']['snippet']['title'] for call in insert.call_args_list],
                             [v['title'] for v in details])
            self.assertEqual([r['state'] for r in dashboard.STATE['results']],['Uploaded','Failed','Uploaded'])
            self.assertEqual([dashboard.load_folder_metadata(f).get('uploaded_id') for f in folders],['first',None,'third'])
            self.assertEqual(dashboard.deletable_folder(folders[0]),folders[0])
            with self.assertRaisesRegex(ValueError,'Already uploaded'):
                dashboard.upload_one_video(service(),folders[0],'Test','','','private')
            video=Path(folders[0])/'video.mp4'
            video.write_bytes(b'new file')
            self.assertIsNone(archive.uploaded(video))

    def test_scene_selection_and_static_subjects(self):
        motion=[(12,10),(12.33,8),(24,9),(36,10)]
        cuts=shorts.scene_boundaries(motion,40)
        self.assertEqual(cuts,[12,24,36])
        self.assertEqual(shorts.scene_clips(40,15,3,motion,[],cuts),[(0,12),(12,12),(24,12)])
        left=np.full((216,384),20,np.uint8)
        cv2.circle(left,(68,108),17,220,-1)
        right=np.fliplr(left).copy()
        result=tracking.track([left]*24+[right]*24,cut_times=[3],detect_objects=True)
        self.assertEqual(result.cuts,[24])
        self.assertLess(result.offsets[23],.1)
        self.assertGreater(result.offsets[24],.9)
        blank=tracking.track([np.zeros_like(left)]*30,detect_objects=True)
        self.assertFalse(blank.offsets)

    @patch('yt_dashboard.get_youtube_service')
    def test_live_source_filters_and_paging(self,service):
        token=self.root/'token'
        token.touch()
        youtube=service.return_value
        stamp=datetime.now(timezone.utc).isoformat()
        youtube.search().list.return_value.execute.return_value={
            'items':[{'id':{'videoId':'one'}},{'id':{'videoId':'two'}}],'nextPageToken':'nxt'}
        youtube.videos().list.return_value.execute.return_value={'items':[
            {'id':str(i),'snippet':dict(title='Item',publishedAt=stamp,channelTitle='A',liveBroadcastContent=status)}
            for i,status in enumerate(['none','live','upcoming'])]}
        with patch.object(dashboard,'TOKEN_PATH',str(token)),patch.dict('os.environ',YOUTUBE_API_KEY=''):
            data=self.client.get('/api/youtube?sources=1&sort=date&window=1h&page=abc').json
        self.assertEqual(data['next_page'],'nxt')
        self.assertEqual(len(data['items']),1)
        kwargs=youtube.search().list.call_args.kwargs
        self.assertEqual((kwargs['order'],kwargs['pageToken']),('date','abc'))
        self.assertNotIn('q',kwargs)

    def test_unfinished_folders_are_separate(self):
        folder=self.root/'channel'/'title [ABCdef00001]'
        folder.mkdir(parents=True)
        (folder/'video.description').touch()
        stage=self.root/'.work-test'
        stage.mkdir()
        (stage/'upload.mp4.part').touch()
        self.assertEqual(self.client.get('/api/library/incomplete').json['items'],
                         [dict(folder=str(folder),id='ABCdef00001')])
        self.assertEqual(self.client.get('/api/library').json,[])

    def test_upload_conversion_uses_a_temporary_file(self):
        import subprocess
        folder=self.root/'square'
        folder.mkdir()
        source=folder/'source.mp4'
        subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','color=size=128x128:duration=3:rate=4',
                        '-f','lavfi','-i','sine=duration=3','-c:v','libx264','-threads','2','-c:a','aac',str(source)],check=True)
        with patch.object(dashboard,'get_youtube_service') as service:
            insert=service.return_value.videos().insert
            def inspect(**kwargs):
                path=Path(kwargs['media_body']._filename)
                self.assertNotEqual(path,source)
                self.assertTrue(path.is_relative_to(folder))
                self.assertTrue(shorts.inspect_media(path)[1])
                dashboard.framing.verify(path,'short')
            from unittest.mock import MagicMock
            def check(**kwargs):
                inspect(**kwargs)
                req=MagicMock()
                req.next_chunk.return_value=(None,{'id':'test'})
                return req
            insert.side_effect=check
            dashboard.batch_upload_worker([str(folder)],'private','short','',24)
            self.assertEqual(dashboard.STATE['status_text'],'Uploaded 1 of 1 videos',dashboard.STATE['logs'])
            self.assertTrue(source.exists())
            self.assertFalse(list(folder.glob('.work-*')))
