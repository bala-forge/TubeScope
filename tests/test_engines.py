"""Rule engines use explicit observations, independent of external services."""
import unittest

from engines.keywords import rank_keywords
from engines.trends import score, snapshot


def topic(volume, term='Market', started=10):
    return {'term': term, 'started': started, 'volume': volume}


class EngineTests(unittest.TestCase):
    def test_volume_and_freshness_are_bounded(self):
        self.assertEqual(score(topic(1000000000), 10), 100)
        self.assertEqual(score(topic(1000000), 10 + 86400), 70)
        self.assertEqual(score(topic(None, started=None), 100), 0)

    def test_refreshes_share_a_bounded_previous_observation(self):
        first = snapshot([topic(500)], None, 1000)
        second = snapshot([topic(1000, 'MARKET')], first, 1300)
        third = snapshot([topic(2000)], second, 1320)
        self.assertEqual(third['items'][0]['previous_volume'], 500)
        self.assertEqual(third['items'][0]['previous_at'], 1000)
        self.assertNotIn('reference', third['reference'])
        self.assertNotIn('previous_at', third['reference']['items'][0])
        self.assertEqual(snapshot([topic(3000)], third, 1800)['items'][0]['previous_volume'], 2000)

    def test_no_false_change_on_new_or_unavailable_reading(self):
        first = snapshot([topic(500)], None, 1000)
        for row, now in [(topic(1000), 1010), (topic(1000, started=25), 1400),
                         (topic(None), 1400), (topic(1000), 90000), (topic(1000, 'Gold'), 1400)]:
            with self.subTest(row=row, now=now):
                self.assertNotIn('previous_at', snapshot([row], first, now)['items'][0])

    def test_autocomplete_merges_canonical_equivalents(self):
        self.assertEqual(rank_keywords(['ＧＯＬＤ'], ['gold']),
                         [{'term': 'ＧＯＬＤ', 'google': 1, 'youtube': 1, 'score': 100}])
