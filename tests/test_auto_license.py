import unittest
from unittest.mock import Mock, patch
import yt_dashboard as app

class AutoLicense(unittest.TestCase):
    def test_recheck(self):
        yt=Mock()
        row=dict(snippet=dict(title='Original',channelTitle='Author',channelId='other',liveBroadcastContent='none'),
                 status=dict(license='creativeCommon',privacyStatus='public',uploadStatus='processed'))
        yt.videos.return_value.list.return_value.execute.return_value={'items':[row]}
        meta=dict(auto_source='12345678901',description='Original by Author CC BY https://www.youtube.com/watch?v=12345678901')
        clip=dict(source_id='12345678901',generated_short=True)
        with patch.object(app,'scan_library',return_value=[]):
            app.verify_auto_source(yt,meta,clip,'dense')
            for key,value in [('license','youtube'),('privacyStatus','private'),('madeForKids',True)]:
                with patch.dict(row['status'],{key:value}),self.assertRaises(ValueError):
                    app.verify_auto_source(yt,meta,clip,'dense')
