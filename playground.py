import argparse
from pathlib import Path

from terminal import Playground


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Lean Playground TUI")
    parser.add_argument("file", nargs="?", type=Path, default=Path(__file__).with_name("Scratch.lean"))
    path = parser.parse_args().file.resolve()
    if not path.is_file():
        parser.error(f"File not found: {path}")
    Playground(path).run()
