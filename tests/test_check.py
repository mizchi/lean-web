import unittest
import subprocess
import tempfile
from pathlib import Path

from checker import check

ROOT = Path(__file__).resolve().parents[1]


class LeanCheckTests(unittest.TestCase):
    def test_sample(self):
        result = check((ROOT / "Scratch.lean").read_text(), ROOT)
        self.assertTrue(result["ok"], result)
        self.assertIn("21", [m["text"] for m in result["messages"]])

    def test_error_then_corrected_proof(self):
        result = check('example : Nat := "x"', ROOT)
        self.assertFalse(result["ok"])
        problem, = result["messages"]
        self.assertEqual((problem["severity"], problem["line"], problem["column"]), ("error", 1, 18))
        self.assertIn("Type mismatch", problem["text"])
        self.assertEqual(check("example : Nat := 1", ROOT), {"ok": True, "messages": []})

    def test_unsolved_goal(self):
        result = check("example (n : Nat) : n = n := by\n  skip", ROOT)
        self.assertFalse(result["ok"])
        self.assertIn("⊢ n = n", result["messages"][0]["text"])

    def test_import_from_project_subdirectory(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "lean-toolchain").write_text((ROOT / "lean-toolchain").read_text())
            (root / "lakefile.toml").write_text('name = "sample"\n[[lean_lib]]\nname = "MyLib"\n')
            (root / "MyLib.lean").write_text("def myValue : Nat := 42\n")
            editor_dir = root / "examples"
            editor_dir.mkdir()
            subprocess.run(["lake", "build", "MyLib"], cwd=root, check=True, capture_output=True)
            result = check("import MyLib\n#eval myValue", editor_dir)
            self.assertTrue(result["ok"], result)
            self.assertEqual(result["messages"][0]["text"], "42")
