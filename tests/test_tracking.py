"""Video tracking and update regressions. No channel or external service required."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np

import research
import yt_dashboard as app
from engines import shorts, tracking


def moving_ball(count=48):
    for x in np.linspace(60, 322, count):
        image = np.full((216, 384), 25, np.uint8)
        cv2.circle(image, (int(x), 108), 17, 225, -1)
        cv2.circle(image, (int(x), 108), 6, 10, -1)
        yield image


class TrackingTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.enterContext(patch.dict(app.STATE, backup_dir=tmp.name, busy=False, logs=[]))
        self.client = app.app.test_client()

    def test_smooth_pan_and_vertical_axis(self):
        for rotate in (False, True):
            frames = [np.repeat(x.T, 2, axis=0) if rotate else x for x in moving_ball()]
            track = tracking.track(frames)
            self.assertEqual(track.axis, 'y' if rotate else 'x')
            self.assertGreater(track.matches, 40)
            self.assertLess(track.offsets[0], .18)
            self.assertGreater(track.offsets[-1], .82)
            self.assertLess(max(abs(np.diff(track.offsets))), .1)
            self.assertTrue(all(0 <= x <= 1 for x in track.offsets))

    def test_manual_target_ignores_larger_distractor(self):
        frames = list(moving_ball())
        for i, image in enumerate(frames):
            x = 320-5*i
            cv2.rectangle(image,(x-35,10),(x+35,70),165,-1)
        track = tracking.track(frames, 'action', [.157,.5])
        self.assertLess(track.offsets[0], .12)
        self.assertGreater(track.offsets[-1], .85)

    def test_cut_resets_trajectory(self):
        frames = list(moving_ball(24))
        track = tracking.track(frames + [255-f for f in frames])
        self.assertIn(24, track.cuts)
        self.assertGreater(track.offsets[23], .8)
        self.assertLess(track.offsets[24], .2)

    def test_static_and_vertical_fallback(self):
        frame = next(moving_ball())
        self.assertEqual(tracking.track([frame]*20).reason, 'No persistent motion')
        self.assertEqual(tracking.track([frame.T]).reason, 'Already vertical')
        pinned = tracking.track([frame]*20, point=[.16,.5])
        self.assertLess(max(pinned.offsets), .1)

    def test_camera_pan_is_not_subject_motion(self):
        pattern = np.random.default_rng(42).integers(0,255,(216,460),dtype=np.uint8)
        frames = [pattern[:,i:i+384] for i in range(0,60,3)]
        self.assertEqual(tracking.track(frames).reason, 'No persistent motion')

    def test_focus_validation_and_frame_scope(self):
        for value in [None,{},dict(point=[-1,0],time=1),dict(point=[.2,2],time=2),
                      dict(point=[0,.4],time=float('nan')),dict(point=[False,0],time=0)]:
            self.assertFalse(app.valid_focus(value))
        self.assertTrue(app.valid_focus(dict(point=[0,1],time=2.5)))
        r=self.client.post('/api/shorts/frame',json={'folder':str(self.root.parent)})
        self.assertEqual(r.status_code,400)
        with patch.object(app,'start_job') as job:
            r=self.client.post('/api/shorts',json=dict(layout='track',seconds=15,count=1,rights=True,
                sources=[dict(id='1234567890a',focus=dict(point=[.5,.5],time=1))]))
            self.assertEqual(r.status_code,400)
            job.assert_not_called()

    def test_tracking_render_lands_in_library(self):
        source = self.root/'source'
        source.mkdir()
        path=source/'test.mp4'
        writer=cv2.VideoWriter(str(path),cv2.VideoWriter_fourcc(*'mp4v'),16,(384,216))
        try:
            for image in moving_ball(48):
                writer.write(cv2.cvtColor(image,cv2.COLOR_GRAY2BGR))
        finally:
            writer.release()
        with self.client.post('/api/shorts/frame',json={'folder':str(source),'time':.5}) as response:
            self.assertEqual(response.mimetype,'image/jpeg')
            self.assertAlmostEqual(float(response.headers['X-Video-Duration']),3,delta=.1)
        motion,_=shorts.observations(path,False)
        self.assertGreater(np.median([score for _,score in motion]),.5)
        opts=dict(layout='track',seconds=15,count=1,motion='action')
        folders=list(shorts.process_source(self.root,dict(path=path,title='Moving object'),opts,lambda *a:None))
        result=app.load_folder_metadata(folders[0])
        self.assertFalse(result['tracking']['fallback'])
        self.assertTrue(result['generated_short'])
        self.assertFalse((Path(folders[0])/'pan.txt').exists())
        cap=cv2.VideoCapture(result['video_file'])
        centers=[]
        try:
            while True:
                ok,frame=cap.read()
                if not ok:
                    break
                self.assertEqual(frame.shape[:2],(1280,720))
                _,x=np.where(frame[:,:,0]>180)
                self.assertGreater(len(x),100)
                centers.append(float(np.mean(x)))
        finally:
            cap.release()
        self.assertEqual(len(centers),48)
        self.assertLess(max(abs(center-360) for center in centers),155)

    def test_bidirectional_flow_and_graphic_guard(self):
        frames=list(moving_ball())
        textured=np.random.default_rng(22).integers(0,255,(80,120),dtype=np.uint8)
        target=tracking.follow_features(textured,np.roll(textured,4,axis=1),np.array([65.,35.]))
        np.testing.assert_allclose(target,[69,35],atol=.5)
        for frame in frames:
            frame[15:82,:169]=255
            cv2.putText(frame,'MARKET NEWS',(5,43),cv2.FONT_HERSHEY_SIMPLEX,.60,0,2)
        result=tracking.track(frames,detect_objects=True)
        self.assertEqual(result.summary()['composition'],'stacked')
        self.assertEqual(result.panel[0],'left')
        self.assertFalse(tracking.track(frames,point=[.16,.5],detect_objects=True).panel)
        self.assertFalse(tracking.track(frames[:4]+list(moving_ball()),detect_objects=True).panel)

    def test_preview_both_ratios_and_scope(self):
        folder=self.root/'source'
        folder.mkdir()
        endpoint='/api/shorts/tracking-preview'
        for kind,shape in [('short',(480,270)),('video',(270,480))]:
            image=next(moving_ball())
            if kind=='video':
                image=image.T.copy()
            else:
                image[15:82,:169]=255
                cv2.putText(image,'MARKET NEWS',(5,43),cv2.FONT_HERSHEY_SIMPLEX,.60,0,2)
            writer=cv2.VideoWriter(str(folder/'input.mp4'),cv2.VideoWriter_fourcc(*'mp4v'),12,image.shape[::-1])
            for _ in range(36):
                writer.write(cv2.cvtColor(image,cv2.COLOR_GRAY2BGR))
            writer.release()
            body=dict(folder=str(folder),format=kind,motion='smooth',time=0)
            self.assertEqual(self.client.post(endpoint,json=dict(body,point=[2,0])).status_code,400)
            self.assertEqual(self.client.post(endpoint,json=dict(body,folder=str(folder.parent.parent))).status_code,400)
            response=self.client.post(endpoint,json=body)
            self.assertEqual(response.status_code,200,response.data[:160])
            self.assertEqual(response.headers['X-Composition'],'stacked' if kind=='short' else 'follow')
            preview=self.root/'preview.mp4'
            preview.write_bytes(response.data)
            video=cv2.VideoCapture(str(preview))
            try:
                ok,first=video.read()
                self.assertTrue(ok)
                self.assertEqual(first.shape[:2],shape)
            finally:
                video.release()

    def test_multiple_subjects_keep_full_frame(self):
        frames=list(moving_ball(24))
        for f in frames:
            f[:]=20
            for x in (50,325):
                cv2.circle(f,(x,100),24,195,-1)
        self.assertEqual(tracking.track(frames,detect_objects=True).reason,'Multiple subjects')

    def test_mixed_folder_is_protected(self):
        folder=self.root/'mixed'
        folder.mkdir()
        (folder/'first.mp4').touch()
        with patch.object(app,'move_to_trash') as trash:
            for item in ['second.mp4','work.txt','unrelated.jpeg']:
                (folder/item).touch()
                r=self.client.post('/api/trash',json={'folders':[str(folder)]})
                self.assertEqual(r.status_code,400)
                (folder/item).unlink()
            trash.assert_not_called()
            (folder/'first.en.vtt').touch()
            (folder/'first.info.json').touch()
            self.assertEqual(app.deletable_folder(str(folder)),str(folder))

    def test_cache_cleanup_drops_live_suggestions(self):
        with patch.object(research,'CACHE',self.root),patch.dict(research._live,{'key':{}}):
            self.assertEqual(self.client.post('/api/research/cache/clear',json={}).status_code,200)
            self.assertFalse(research._live)
