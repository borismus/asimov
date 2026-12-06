import unittest

from graph_rules import check_board


def assembly(*parts):
    return {'slots': [{'fill': part, 'job': 'is an ingredient'} for part in parts]}


class DirectPartsTest(unittest.TestCase):
    def test_ingredient_at_any_depth(self):
        cards = {'stainless': assembly('steel', 'chromium'), 'steel': assembly('iron'),
                 'sink': assembly('stainless', 'iron')}
        with self.assertRaisesRegex(ValueError, 'stainless -> steel -> iron'):
            check_board(cards, {}, {})
        cards['sink'] = assembly('stainless')
        check_board(cards, {}, {})

    def test_independent_branches_and_reviewed_roles(self):
        cards = {'bicycle': assembly('bearings', 'frame'), 'bearings': assembly('steel'),
                 'frame': assembly('steel')}
        check_board(cards, {}, {})
        cards['bicycle'] = assembly('bearings', 'steel')
        uses = {'bicycle': {'steel': {'part': '', 'job': 'is an ingredient',
                                      'through': ['bearings'], 'reason': 'Steel forms the frame.'}}}
        check_board(cards, {}, uses)
        cards['bicycle']['slots'].append(assembly('frame')['slots'][0])
        with self.assertRaisesRegex(ValueError, 'frame -> steel'):
            check_board(cards, {}, uses)
        cards['bicycle']['slots'].pop()
        cards['bicycle']['slots'][1]['job'] = 'reduces friction'
        with self.assertRaisesRegex(ValueError, 'bearings -> steel'):
            check_board(cards, {}, uses)

    def test_later_fillers(self):
        cards = {'camera': assembly('glass'), 'lens': assembly('glass')}
        cards['camera']['slots'][0]['later'] = ['lens']
        check_board(cards, {}, {})
        cards['camera']['slots'].append(assembly('housing')['slots'][0])
        cards['lens'] = assembly('glass', 'housing')
        with self.assertRaisesRegex(ValueError, 'lens -> housing'):
            check_board(cards, {}, {})

    def test_invalid_structural_links(self):
        for cards, effects in [
            ({'a': assembly('a')}, {}),
            ({'a': assembly('b'), 'b': assembly('a')}, {}),
            ({'a': assembly('b', 'b')}, {}),
            ({'a': assembly('b')}, {'a': [{'card': 'b', 'effect': 'x'}]}),
            ({}, {'a': [{'card': 'a', 'effect': 'x'}]}),
            ({}, {'a': [{'card': 'b', 'effect': 'x'}] * 2}),
        ]:
            with self.subTest(cards=cards, effects=effects), self.assertRaises(ValueError):
                check_board(cards, effects, {})
        check_board({}, {'a': [{'card': 'b', 'effect': 'x'}, {'card': 'b', 'effect': 'y'}]}, {})


if __name__ == '__main__':
    unittest.main()
