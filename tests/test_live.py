"""Offline tests for discovery signals and per-video Studio imports."""
import io
import unittest
from unittest.mock import patch

import yt_dashboard as studio


class LiveTests(unittest.TestCase):
    def setUp(self):
        self.client = studio.app.test_client()

    def test_observations_use_measured_time_and_reset(self):
        with patch.dict(studio._samples, {}, clear=True):
            self.assertEqual(studio.observed_pace('A', 1000, 50), {})
            self.assertEqual(studio.observed_pace('A', 1100, 200), {})
            self.assertEqual(studio.observed_pace('A', 1200, 650),
                             dict(recent_vph=1200, measured_seconds=600, gained=200))
            self.assertEqual(studio.observed_pace('A', 10, 1000), {})
            self.assertEqual(studio.observed_pace('A', 100, 90000), {})
            self.assertEqual(studio.observed_pace('A', None, 91000), {})

    def test_durations_and_search_window(self):
        self.assertEqual(studio.youtube_duration('PT37S'), '0:37')
        self.assertEqual(studio.youtube_duration('PT1H4M'), '1:04:00')
        self.assertEqual(studio.youtube_duration(None), '')
        self.assertEqual(self.client.get('/api/youtube?q=test&days=100').status_code, 400)

    def test_studio_csv(self):
        data = ('Content,Video title,Subscribers,Views\nTotal,,5,500\n'
                'ab0123456_z,"Test, title",-1,"1,000"\nab0123456_x,Missing,1,0\n')
        result = self.client.post('/api/subscribers/import',
                                  data={'file': (io.BytesIO(data.encode('utf-8-sig')), 'Table.csv')})
        self.assertEqual(result.json, {'metric': 'net', 'videos': {
            'ab0123456_z': {'subscribers': -1, 'views': 1000}}})

    def test_subscriber_gains(self):
        data = 'Video ID\tSubscribers gained\tViews\n0123456789A\t12\t3200'
        result = self.client.post('/api/subscribers/import',
                                  data={'file': (io.BytesIO(data.encode('utf-16')), 'Table.csv')})
        self.assertEqual(result.json['metric'], 'gained')
        self.assertEqual(result.json['videos']['0123456789A']['subscribers'], 12)
        invalid = self.client.post('/api/subscribers/import',
                                   data={'file': (io.BytesIO(b'Content,Views\n0123456789A,1'), 'Table.csv')})
        self.assertEqual(invalid.status_code, 400)

    @patch('yt_dashboard.GOOGLE_API_AVAILABLE', True)
    @patch('yt_dashboard.get_youtube_service')
    def test_mine_reports_verified_channel_and_current_stats(self, get_service):
        yt = get_service.return_value
        yt.channels().list.return_value.execute.return_value = {'items': [
            {'id': 'mine', 'snippet': {'title': 'Studio'},
             'contentDetails': {'relatedPlaylists': {'uploads': 'playlist'}}}]}
        yt.playlistItems().list.return_value.execute.return_value = {
            'items': [{'contentDetails': {'videoId': 'abc'}}]}
        yt.videos().list.return_value.execute.return_value = {'items': [
            {'id': 'abc', 'statistics': {'viewCount': '420'}, 'contentDetails': {'duration': 'PT12S'},
             'snippet': {'channelId': 'mine', 'channelTitle': 'Studio', 'title': 'Sunrise',
                         'publishedAt': '2026-01-01T00:00:00Z'}}]}
        with patch('yt_dashboard.TOKEN_PATH', __file__):
            result = self.client.get('/api/youtube?mine=1').json
        self.assertEqual(result['account']['id'], 'mine')
        self.assertEqual(result['items'][0]['duration'], '0:12')
        self.assertEqual(result['items'][0]['views'], 420)
        get_service.assert_called_once_with(interactive=False)
        yt.videos().insert.assert_not_called()

