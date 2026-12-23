import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yt_dashboard as dashboard
from engines import framing, shorts


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'),'requires FFmpeg')
class FramingTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(dashboard.STATE,backup_dir=str(self.root),logs=[]))

    def source(self, size, sar='1'):
        folder = self.root/(size+'-'+sar.replace('/','_'))
        folder.mkdir()
        path = folder/'original.mp4'
        subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i',f'testsrc2=size={size}:duration=2:rate=4',
                        '-f','lavfi','-i','sine=duration=2','-vf','setsar='+sar,'-c:v','libx264',
                        '-threads','2','-c:a','aac',str(path)],check=True)
        return path

    def check_output(self, source, kind):
        output = dashboard.ensure_youtube_ready_mp4(str(source),kind)
        info = framing.probe(output)
        self.assertEqual(info['rotation'],0)
        self.assertEqual(info['pixel_ratio'],1)
        w,h = info['width'],info['height']
        self.assertEqual(w*16,h*9) if kind=='short' else self.assertEqual(w*9,h*16)
        self.assertTrue(shorts.inspect_media(output)[1])
        return output

    def test_nonstandard_and_square_sources(self):
        for size,kind in [('320x400','short'),('320x240','video'),('300x300','short'),('300x300','video')]:
            with self.subTest(size=size,kind=kind):
                path = self.root/(size+'-1')/'original.mp4'
                if not path.exists():
                    path = self.source(size)
                original = path.read_bytes()
                self.check_output(path,kind)
                self.assertEqual(path.read_bytes(),original)

    def test_rotation_and_anamorphic_pixels(self):
        path = self.source('320x180')
        rotated = path.with_name('phone.mp4')
        subprocess.run(['ffmpeg','-v','error','-display_rotation','90','-i',str(path),'-c','copy',str(rotated)],check=True)
        self.assertEqual(framing.display_size(framing.probe(rotated)),(180,320))
        self.check_output(rotated,'short')
        self.check_output(rotated,'video')
        self.check_output(self.source('320x180','4/3'),'video')

    def test_mixed_batch_uses_library_type_per_item(self):
        paths = [self.source('180x320'),self.source('320x180')]
        for path,kind in zip(paths,['short','video']):
            self.assertEqual(self.check_output(path,kind),str(path))
        with patch.object(dashboard,'get_youtube_service') as service, \
             patch.object(dashboard,'ensure_youtube_ready_mp4',wraps=dashboard.ensure_youtube_ready_mp4) as convert:
            insert = service.return_value.videos().insert
            insert.return_value.next_chunk.side_effect=[(None,{'id':'one'}),(None,{'id':'two'})]
            dashboard.batch_upload_worker([str(p.parent) for p in paths],'private','auto','',24)
            self.assertEqual([call.kwargs['upload_type'] for call in convert.call_args_list],['short','video'])
            self.assertEqual(insert.call_count,2)
            self.assertIn('#Shorts',insert.call_args_list[0].kwargs['body']['snippet']['description'])
            self.assertNotIn('#Shorts',insert.call_args_list[1].kwargs['body']['snippet']['description'])

    def test_fit_and_crop_short_outputs(self):
        source = self.source('320x240')
        for layout in ('fit','crop'):
            folder = self.root/layout
            folder.mkdir()
            shorts.render(source,folder,dict(start=0,length=2),layout)
            info = framing.probe(folder/'short.mp4')
            self.assertEqual((info['width'],info['height'],info['pixel_ratio']),(720,1280,1))
