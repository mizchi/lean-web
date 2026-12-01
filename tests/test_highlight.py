import unittest
from pathlib import Path

from textual.widgets import TextArea

from terminal import Playground


class EditorHighlightTests(unittest.IsolatedAsyncioTestCase):
    async def test_edit_recolors_a_nested_comment(self):
        app = Playground(Path(__file__).resolve().parents[1] / "Scratch.lean")
        async with app.run_test() as pilot:
            editor = app.query_one(TextArea)
            editor.load_text('/- outer /- inner -/\n#eval 42\n-/')
            await pilot.pause()
            def color(column):
                return editor.get_line(1).get_style_at_offset(app.console, column).color

            comment = color(0)
            self.assertIsNotNone(comment)
            self.assertEqual(color(6), comment)
            editor.replace('-- closed', (0, 0), (0, len(editor.get_line(0).plain)))
            await pilot.pause()
            self.assertEqual(editor.get_line(1).plain, '#eval 42')
            self.assertEqual(color(0), color(1))
            self.assertEqual(len({color(0), color(6), comment}), 3)
