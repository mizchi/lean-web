import os
import subprocess
import unittest
from unittest.mock import patch

from tutor import ask, build_prompt


PACKET = {
    "filename": "Example.lean",
    "revision": 3,
    "cursor": {"line": 2, "column": 7},
    "selection": "skip",
    "excerpt": "example : 1 = 1 := by\n  skip",
    "diagnostics": [{"severity": "warning", "line": 4, "column": 2, "text": "unused variable"}],
    "goal": "unsolved goals\n⊢ 1 = 1",
    "question": "どの補題が使えますか？",
    "hintLevel": "L1",
}


class TutorTests(unittest.TestCase):
    def test_context_starts_with_nearest_goal(self):
        prompt = build_prompt(PACKET)
        self.assertLess(prompt.index("⊢ 1 = 1"), prompt.index("unused variable"))
        self.assertLess(prompt.index("unused variable"), prompt.index("example :"))
        for text in ("Example.lean", "warning", '"selection": "skip"', PACKET["question"]):
            self.assertIn(text, prompt)

    def test_hint_levels(self):
        for level, rule in [
            ("L0", "ゴールを平易な言葉で言い換えるだけ"),
            ("L1", "概念や補題の名前"),
            ("L2", "方針や次の一手"),
            ("L3", "最小の一手"),
            ("L4", "修正後のコード全体"),
        ]:
            with self.subTest(level=level):
                prompt = build_prompt({**PACKET, "hintLevel": level})
                self.assertIn(level, prompt)
                self.assertIn(rule, prompt)
                if level in ("L0", "L1", "L2"):
                    self.assertIn("コードも証明全体も書かない", prompt)
                else:
                    self.assertIn("明示的に", prompt)
                    self.assertIn("```lean", prompt)
                    self.assertIn("1 つだけ", prompt)

    @patch.dict(os.environ, LEAN_WEB_TUTOR_MOCK="1")
    @patch("tutor.subprocess.run")
    def test_mock_returns_one_lean_block_without_cli(self, run):
        answer = ask(PACKET)
        self.assertEqual(answer, ask(PACKET))
        self.assertEqual(answer.count("```lean"), 1)
        self.assertIn("```lean\nrfl\n```", answer)
        run.assert_not_called()

    @patch.dict(os.environ, LEAN_WEB_TUTOR_MOCK="0")
    @patch("tutor.subprocess.run")
    def test_cli_receives_prompt_on_stdin(self, run):
        run.return_value = subprocess.CompletedProcess([], 0, "反射律です。\n", "")
        self.assertEqual(ask(PACKET), "反射律です。")
        self.assertEqual(run.call_args.args[0][:2], ["claude", "-p"])
        self.assertEqual(run.call_args.kwargs["input"], build_prompt(PACKET))
        self.assertEqual(run.call_args.kwargs["timeout"], 180)

    @patch.dict(os.environ, LEAN_WEB_TUTOR_MOCK="0")
    @patch("tutor.subprocess.run")
    def test_cli_errors(self, run):
        run.return_value = subprocess.CompletedProcess([], 1, "", "ログインしてください")
        with self.assertRaisesRegex(RuntimeError, "ログインしてください"):
            ask(PACKET)
        run.side_effect = subprocess.TimeoutExpired("claude", 180)
        with self.assertRaisesRegex(RuntimeError, "タイムアウト"):
            ask(PACKET)
