# Limusic Fork — Agent Development Guide

## Live UI Development (No Full Release Recompile)

Never run a full release `tauri build` (~4 min LTO + `dylibbundler` + codesign) while iterating on Svelte/CSS UI changes. Use the **Vite HMR + Tauri debug** workflow instead: the debug binary compiles once in seconds, and every edit under `ui/src/` hot-reloads in `<100 ms` inside the live app window.

### 1. Stop any running release app
Tauri's single-instance guard redirects launches to an already-running `limusic-app` process. Quit it cleanly first:

```bash
pkill -TERM -x limusic-app || true
```

### 2. Start the Vite HMR dev server (`ui/`)
Run as a background daemon on port `5183` (matches `devUrl` in `src-tauri/tauri.conf.json`):

```bash
cd ui && pnpm dev --port 5183 --strictPort
```

### 3. Launch the Tauri debug app against Vite
Pass an empty `beforeDevCommand` (since Vite is already running in `ui/`) and export Homebrew's lib dir on macOS so `libmpv.2.dylib` links and loads:

```bash
BREW_PREFIX="$(brew --prefix)"
LIBRARY_PATH="$BREW_PREFIX/lib:${LIBRARY_PATH:-}" \
DYLD_LIBRARY_PATH="$BREW_PREFIX/lib:${DYLD_LIBRARY_PATH:-}" \
  pnpm dlx @tauri-apps/cli@2.11.5 dev --config '{"build":{"beforeDevCommand":""}}'
```

Once the window opens, edit any `.svelte`, `.css`, or `.ts` file under `ui/src/` and Vite HMR updates the live window immediately without recompiling Rust.

### 4. Capture live screenshots for visual verification (macOS)
To inspect the live window silently without stealing focus:

```bash
PID="$(pgrep -fn 'target/debug/limusic-app')"
WID="$(swift -e "
import CoreGraphics
if let list = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] {
    for w in list {
        if let pid = w[kCGWindowOwnerPID as String] as? Int, pid == $PID,
           let b = w[kCGWindowBounds as String] as? [String: Any],
           let width = b[\"Width\"] as? Double, width > 400,
           let id = w[kCGWindowNumber as String] as? Int {
            print(id); break
        }
    }
}
")"
screencapture -x -o -l "$WID" /tmp/limusic-live.png
```

### 5. Dev vs. Release `localStorage` gotcha
`tauri dev` serves from `http://localhost:5183`, which has a separate WebView `localStorage` origin from the packaged app (`tauri://localhost`). UI preferences (`primary-theme`, `custom-theme`, `appearance.translucentChrome`) will not mirror automatically between the two—when testing themes or layout changes, verify with both `translucentChrome` on/off and with custom accent overrides in mind.

---

## Fast Checks Before Committing

```bash
cd ui && pnpm check && pnpm test
```

For Rust edits on macOS:

```bash
LIBRARY_PATH="$(brew --prefix)/lib:${LIBRARY_PATH:-}" cargo check --manifest-path src-tauri/Cargo.toml
```

---

## Final macOS Release Build & Local Install

Stop the `tauri dev` and Vite dev processes before relaunching the installed app:

```bash
BREW_PREFIX="$(brew --prefix)"
export LIBRARY_PATH="$BREW_PREFIX/lib:${LIBRARY_PATH:-}"

(cd ui && pnpm build)
pnpm dlx @tauri-apps/cli@2.11.5 build --bundles app \
  --config '{"build":{"beforeBuildCommand":""},"bundle":{"createUpdaterArtifacts":false}}'

APP="target/release/bundle/macos/limusic.app"
BIN="$APP/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$APP/Contents/Info.plist")"

# Bundle Homebrew dylibs, deduplicate LC_RPATHs (dyld rejects duplicates), and ad-hoc sign
dylibbundler -cd -of -b -x "$BIN" -d "$APP/Contents/Frameworks" \
  -p "@executable_path/../Frameworks" -s "$BREW_PREFIX/lib" < /dev/null
find "$APP" -type f -print0 | while IFS= read -r -d '' f; do
  otool -l "$f" 2>/dev/null \
    | awk '/LC_RPATH/{g=1} g&&/^[[:space:]]*path /{sub(/^[[:space:]]*path /, ""); sub(/ \(offset [0-9]+\)$/, ""); print; g=0}' \
    | sort | uniq -c | while read -r n rp; do
        [ "$n" -gt 1 ] || continue
        i=1; while [ "$i" -lt "$n" ]; do install_name_tool -delete_rpath "$rp" "$f"; i=$((i + 1)); done
      done
done
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

# Install and relaunch (use ditto to preserve bundle metadata & signature)
pkill -TERM -x limusic-app || true
rm -rf /Applications/limusic.app
ditto "$APP" /Applications/limusic.app
xattr -dr com.apple.quarantine /Applications/limusic.app 2>/dev/null || true
open -a /Applications/limusic.app
```

---

## Fork Releases (`kvn1351/limusic`)

1. Bump `version` in both `Cargo.toml` and `src-tauri/tauri.conf.json`, run `cargo metadata --format-version 1 >/dev/null` to update `Cargo.lock`, and commit.
2. Tag `v<version>` and push both `master` and the tag to `origin`.
3. Create the GitHub pre-release (`--prerelease --latest=false`) with an initial `latest.json` (`"platforms": {}`), then dispatch `macos-release.yml`, `linux-release.yml`, and `windows-release.yml` with `-f tag=v<version>`.
