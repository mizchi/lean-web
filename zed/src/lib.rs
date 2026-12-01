use std::path::Path;
use zed_extension_api::{self as zed, settings::LspSettings};

struct LeanWebPreview;

impl zed::Extension for LeanWebPreview {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        id: &zed::LanguageServerId,
        worktree: &zed::Worktree,
    ) -> zed::Result<zed::Command> {
        let settings = LspSettings::for_worktree(id.as_ref(), worktree)?;
        let root = worktree.root_path();
        let root = Path::new(&root);
        let proxy_name = match zed::current_platform().0 {
            zed::Os::Windows => "lean-proxy.exe",
            _ => "lean-proxy",
        };
        // A dev extension is built in its checkout. Keep the native proxy paired with it.
        let bundled = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../vendor/zed-lean4/target/release")
            .join(proxy_name);
        let proxy = worktree
            .which(&bundled.to_string_lossy())
            .ok_or("Build the Lean Web Preview extension with `just zed`, then reinstall it.")?;

        let mut args = vec![
            "--goals-file".into(),
            root.join(".lake/InfoView.md")
                .to_string_lossy()
                .into_owned(),
            "--".into(),
        ];
        if let Some((path, arguments)) = settings.binary.and_then(|b| Some((b.path?, b.arguments)))
        {
            args.push(path);
            args.extend(arguments.unwrap_or_default());
        } else if ["lakefile.toml", "lakefile.lean"]
            .iter()
            .any(|p| worktree.read_text_file(p).is_ok())
        {
            args.push(
                worktree
                    .which("lake")
                    .ok_or("lake is missing from PATH; install elan.")?,
            );
            args.extend(["serve".into(), "--".into()]);
        } else {
            args.push(
                worktree
                    .which("lean")
                    .ok_or("lean is missing from PATH; install elan.")?,
            );
            args.push("--server".into());
        }
        Ok(zed::Command {
            command: proxy,
            args,
            env: vec![],
        })
    }
}

zed::register_extension!(LeanWebPreview);
