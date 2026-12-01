import asyncio
from pathlib import Path

from pygments.lexer import inherit
from pygments.lexers.lean import Lean4Lexer
from pygments.token import Comment, Generic, Keyword, Number, String
from rich.style import Style
from rich.syntax import ANSISyntaxTheme, Syntax
from rich.text import Text
from textual import work
from textual.app import App, ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal, Vertical, VerticalScroll
from textual.widgets import Footer, Header, Label, Static, TextArea

from checker import check


class LeanLexer(Lean4Lexer):
    # At the start of a line, Pygments' word boundary before '#' misses Lean commands.
    tokens = {"root": [(r"#[^\W\d]\w*", Keyword.Namespace), inherit]}


class LeanEditor(TextArea):
    syntax = Syntax("", LeanLexer(stripnl=False, ensurenl=False), theme=ANSISyntaxTheme({
        Keyword: Style(color="#dab6ef"), Keyword.Type: Style(color="#8ed6dc"),
        Number: Style(color="#a4bdff"), String: Style(color="#efbf89"),
        Comment: Style(color="#99b2a4"), String.Doc: Style(color="#99b2a4"),
        Generic.Error: Style(color="#ffad99"),
    }))

    def _build_highlight_map(self) -> None:
        super()._build_highlight_map()
        # Lex the full document so a comment opened on an earlier line retains its state.
        self.styled_lines = self.syntax.highlight(self.text).split("\n", allow_blank=True)

    def get_line(self, line_index: int) -> Text:
        # TextArea applies selection and cursor styles to the returned line in place.
        return self.styled_lines[line_index].copy()


class Playground(App):
    TITLE = "Lean Playground"
    BINDINGS = [
        Binding("ctrl+r", "check", "検査", priority=True),
        Binding("f5", "check", show=False, priority=True),
        Binding("ctrl+q", "quit", "終了", priority=True),
    ]
    CSS = """
    Screen { background: #101c26; }
    #editor-panel { width: 3fr; }
    #result-panel { width: 2fr; background: #152631; }
    Label { padding: 0 1; background: #21414a; color: #bde4dc; width: 100%; }
    TextArea { height: 1fr; }
    #output { padding: 1; }
    .narrow Horizontal { layout: vertical; }
    .narrow #editor-panel, .narrow #result-panel { width: 100%; }
    .narrow #editor-panel { height: 3fr; }
    .narrow #result-panel { height: 2fr; }
    """

    def __init__(self, path: Path):
        super().__init__()
        self.path = path
        self.busy = False
        self.checked_source = None

    def compose(self) -> ComposeResult:
        yield Header()
        with Horizontal():
            with Vertical(id="editor-panel"):
                yield Label(self.path.name, markup=False)
                yield LeanEditor(self.path.read_text(), id="editor", show_line_numbers=True)
            with Vertical(id="result-panel"):
                yield Label("検査結果", id="status")
                with VerticalScroll():
                    yield Static("Ctrl+R で検査", id="output", markup=False)
        yield Footer()

    def on_mount(self):
        self.query_one(TextArea).focus()

    def on_resize(self, event):
        self.screen.set_class(event.size.width < 78, "narrow")

    def on_text_area_changed(self):
        if self.checked_source is not None and self.checked_source != self.query_one(TextArea).text:
            self.query_one("#status", Label).update("検査結果 · 編集あり")

    @work
    async def action_check(self):
        if self.busy:
            return
        self.busy = True
        try:
            source = self.query_one(TextArea).text
            status = self.query_one("#status", Label)
            status.update("検査中…")
            result = await asyncio.to_thread(check, source, self.path.parent)
            entries = []
            for message in result["messages"]:
                where = f"  {message['line']}:{message['column']}" if message["line"] else ""
                entries.append(f"{message['severity']}{where}\n{message['text']}")
            self.query_one("#output", Static).update("\n\n".join(entries) or "診断はありません。")
            self.checked_source = source
            caption = "成功" if result["ok"] else "失敗"
            if source != self.query_one(TextArea).text:
                caption += " · 編集あり"
            status.update("検査結果 · " + caption)
        finally:
            self.busy = False
