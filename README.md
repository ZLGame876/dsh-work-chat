# Work / Web Chat (`@local/dsh-work-chat`)

A self-owned DSH desktop plugin that toggles between two modes in the same window:

- **工作 (Work)** — the normal DSH Agent interface. API calls and token usage happen only here.
- **网页版聊天 (Web Chat)** — embeds the official DeepSeek web chat at `https://chat.deepseek.com/` inside a leased Electron `<webview>`. Scrollable page area covers the DSH workspace below the titlebar; no DSH agent call is made for typing in this mode.

## Usage

After installing/restarting DSH, a small segmented control **工作 | 网页版聊天** sits at the top center of the titlebar. Click it to switch at any time. The choice is remembered in `localStorage`.

The chat webview is created lazily on the first switch to Web Chat and kept alive while hidden, so switching back and forth does not reload the page or lose the current conversation. `userToken` from the official chat page is saved to DSH `localStorage` under `dsh-work-chat:login:v1` (plain text, local only) and restored once on the next load so you do not need to log in again after every restart. Explicitly logging out on the page clears the stored copy. To remove it manually, clear that localStorage key in the DSH app.

### Right-click menu: text and images

Electron's leased `<webview>` has no default context menu. This plugin adds a small host-drawn right-click menu inside Web Chat:

- **Text**: select text and right-click → **复制**. The captured selection text is written to the clipboard from the host (so it also works for non-editable selection after the host menu takes focus), with the guest `view.copy()` as fallback. Editable fields also show **粘贴 / 剪切 / 全选**.
- **Images**: right-click an image in a message → **复制图片**. If the Electron `<webview>` DOM exposes `copyImageAt(x, y)`, that is used. On builds without that DOM method (this DSH desktop build reports `copyImageAt=undefined`), a small script inside the guest finds the image at the clicked guest point, fetches its bytes, converts non-PNG to PNG if needed (`createImageBitmap` + `OffscreenCanvas`), and returns a PNG data URL. The **host renderer** then writes that PNG with `navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])`.
- Image fetching handles the two DeepSeek image sources: a fresh upload may be a same-page `blob:` URL, while a reloaded conversation serves images from the cross-origin `files.deepseeksvc.com` CDN. The guest tries `fetch(src, { credentials: 'omit' })` first (the CDN's signed URL passes CORS anonymously); `credentials: 'include'` is the fallback for same-origin images. The current Electron build denies clipboard-write in the guest document, so the clipboard write happens in the host only.
- A small toast reports **已复制图片 / 已复制图片失败** after the click; failures are no longer swallowed silently.
- The menu only appears for a text selection, an editable target, or an image media target; a transparent backdrop closes it on an outside click, and Escape closes it too.
- Clipboard-write permission is required from the DSH host document (the same permission that text copying uses).

### Third-party cleanup

On load the plugin removes leftover `dsh-chat-mode:*` and `dsh-webview-spike:*` keys from DSH `localStorage` (written by the uninstalled third-party plugin), including any saved plaintext web login copy. The third-party package and its empty `@starplume` scope folder were removed from the desktop profile.

## Requirements / limits

- DSH desktop (main window) with `window.dshDesktop.protocolVersion === 1` and `window.dshDesktop.browser` (the leased webview bridge). The plain browser version of DSH has no `dshDesktop.browser`, so Web Chat shows a message instead of a page.
- Windows verified here; layout also works on macOS/Linux desktops as far as DSH's own `--dsh-frame-chrome-top` allows.
- The embedded web page is DeepSeek's official site; login and site availability are controlled by DeepSeek. This plugin is unofficial.
- Webview pop-up/new-window links are not handled specially; main-frame navigation is normal.

## Files

- `index.js` — empty host `apply()`, no host routes or tasks.
- `client.js` — titlebar segmented control, chat overlay, leased webview lifecycle, login token save/restore.
- `cordis.patch.yml` — inserts bundle row `work-chat`.

## Storage keys

- `dsh-work-chat:mode:v1` — last selected mode (`work` or `chat`).
- `dsh-work-chat:login:v1` — `{ v: 1, token, savedAt }`, plain text copy of the official page's `localStorage.userToken`.
