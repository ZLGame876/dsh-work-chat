/**
 * Client half of the Work / Web Chat plugin.
 *
 * Registers a titlebar segmented control and a chat overlay in `shell.overlay`.
 * Web Chat uses DSH Desktop's leased-webview bridge (`dshDesktop.browser`) and
 * loads the official DeepSeek web chat inside an Electron <webview>. The guest
 * is created lazily on the first switch to Web Chat and stays alive while the
 * overlay is hidden, so Work <-> Web Chat toggles do not reload the page.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-work-chat',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const NS = 'workChat'
    const STORE_MODE = 'dsh-work-chat:mode:v1'
    const STORE_LOGIN = 'dsh-work-chat:login:v1'
    const WORKSPACE_KEY = 'dsh-work-chat:workspace:v1'
    const CHAT_URL = 'https://chat.deepseek.com/'
    const CHAT_ORIGIN = 'https://chat.deepseek.com'

    const zh = {
      work: '工作',
      chat: '网页版聊天',
      workHint: '切换到工作模式（DSH 原生 Agent 界面）',
      chatHint: '切换到网页版聊天模式（内嵌 DeepSeek 官网，不消耗 DSH API token）',
      initializing: '正在建立网页会话…',
      loading: '正在加载网页版聊天…',
      retry: '重试',
      noBridge: '当前窗口没有桌面 webview 桥（dshDesktop.browser），无法打开网页版聊天模式。请在 DSH 桌面端主窗口中使用。',
      failed: '网页加载失败：{message}',
      crashed: '网页进程已退出，请点重试。',
      badReservation: '网页会话初始化失败：返回值无效。',
      paste: '粘贴',
      copy: '复制',
      copyImage: '复制图片',
      imageCopied: '已复制图片',
      copyImageFailed: '复制图片失败：{message}',
      cut: '剪切',
      selectAll: '全选',
    }
    const en = {
      work: 'Work',
      chat: 'Web Chat',
      workHint: 'Switch to Work mode (native DSH Agent UI)',
      chatHint: 'Switch to Web Chat mode (official DeepSeek website in a webview; no DSH API tokens)',
      initializing: 'Starting web session…',
      loading: 'Loading Web Chat…',
      retry: 'Retry',
      noBridge: 'No desktop webview bridge (dshDesktop.browser) in this window; Web Chat is available only in the DSH Desktop main window.',
      failed: 'Failed to load page: {message}',
      crashed: 'The web page process exited. Click Retry.',
      badReservation: 'Web session initialization failed: invalid reservation.',
      paste: 'Paste',
      copy: 'Copy',
      copyImage: 'Copy image',
      imageCopied: 'Image copied',
      copyImageFailed: 'Copy image failed: {message}',
      cut: 'Cut',
      selectAll: 'Select all',
    }

    function readMode() {
      try {
        return globalThis.localStorage?.getItem(STORE_MODE) === 'chat' ? 'chat' : 'work'
      } catch {
        return 'work'
      }
    }
    function persistMode(mode) {
      try { globalThis.localStorage?.setItem(STORE_MODE, mode) } catch {}
    }
    function readSavedToken() {
      try {
        const raw = globalThis.localStorage?.getItem(STORE_LOGIN)
        if (!raw) return ''
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed.token === 'string' ? parsed.token : ''
      } catch {
        return ''
      }
    }
    function writeSavedToken(token) {
      try {
        globalThis.localStorage?.setItem(STORE_LOGIN, JSON.stringify({ v: 1, token, savedAt: Date.now() }))
      } catch {}
    }
    function clearSavedToken() {
      try { globalThis.localStorage?.removeItem(STORE_LOGIN) } catch {}
    }

    // Fixed scripts; the token value is passed as JSON data, never as code.
    const SCRIPT_READ_USER_TOKEN =
      '(() => { try { const value = localStorage.getItem("userToken"); ' +
      'return typeof value === "string" ? value : ""; } catch (error) { return ""; } })()'
    function scriptWriteUserToken(token) {
      return '(() => { try { const token = ' + JSON.stringify(token) + '; ' +
        'if (typeof token !== "string" || token.length === 0) return false; ' +
        'localStorage.setItem("userToken", token); return true; } catch (error) { return false; } })()'
    }
    function isChatUrl(url) {
      try { return new URL(url).origin === CHAT_ORIGIN } catch { return false }
    }
    function isSignInUrl(url) {
      try { return new URL(url).pathname.startsWith('/sign_in') } catch { return true }
    }

    const rootStyle = {
      position: 'absolute',
      inset: 0,
      overflow: 'clip',
      pointerEvents: 'none',
      zIndex: 30,
    }
    const chatLayerBaseStyle = {
      position: 'absolute',
      top: 'var(--dsh-frame-chrome-top, 0px)',
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 1,
      background: 'var(--dsw-alias-bg-base, #ffffff)',
      overflow: 'hidden',
    }
    const maskStyle = {
      position: 'absolute',
      inset: 0,
      zIndex: 3,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'var(--dsw-alias-bg-base, #ffffff)',
      color: 'var(--dsw-alias-label-secondary, #667085)',
      fontSize: 13,
      fontFamily: 'inherit',
      textAlign: 'center',
      padding: 24,
      boxSizing: 'border-box',
    }
    const errorCardStyle = {
      maxWidth: 520,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: 14,
      lineHeight: 1.7,
    }
    const retryStyle = {
      height: 30,
      padding: '0 16px',
      borderRadius: 8,
      border: '1px solid var(--dsw-alias-brand-primary, #4d6bfe)',
      background: 'var(--dsw-alias-brand-primary, #4d6bfe)',
      color: '#ffffff',
      fontSize: 12,
      fontFamily: 'inherit',
      cursor: 'pointer',
    }
    const barStyle = {
      position: 'fixed',
      top: 5,
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: 60,
      display: 'flex',
      alignItems: 'center',
      gap: 2,
      padding: 2,
      height: 28,
      boxSizing: 'border-box',
      borderRadius: 9,
      background: 'var(--dsw-alias-bg-layer-2, rgba(255,255,255,.94))',
      border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
      boxShadow: '0 2px 8px rgba(0,0,0,.12)',
      pointerEvents: 'auto',
      WebkitAppRegion: 'no-drag',
      fontFamily: 'inherit',
      whiteSpace: 'nowrap',
    }
    function menuItemStyle() {
      return {
        display: 'block',
        width: '100%',
        boxSizing: 'border-box',
        padding: '6px 12px',
        border: 'none',
        borderRadius: 5,
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary, #1f2328)',
        fontSize: 12.5,
        fontFamily: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        outline: 'none',
      }
    }
    function tabStyle(active) {
      return {
        height: 22,
        padding: '0 10px',
        border: 'none',
        borderRadius: 7,
        background: active ? 'var(--dsw-alias-brand-primary, #4d6bfe)' : 'transparent',
        color: active ? '#ffffff' : 'var(--dsw-alias-label-secondary, #667085)',
        fontSize: 12,
        lineHeight: '22px',
        fontWeight: active ? 600 : 500,
        fontFamily: 'inherit',
        cursor: 'pointer',
        outline: 'none',
        whiteSpace: 'nowrap',
      }
    }

    function WorkChatRoot(props) {
      const { t } = props
      const [mode, setMode] = useState(readMode)
      const [phase, setPhase] = useState('idle') // idle | acquiring | loading | ready | error
      const [error, setError] = useState('')
      const [ctxMenu, setCtxMenu] = useState(null)
      const [copyNotice, setCopyNotice] = useState('')

      const containerRef = useRef(null)
      const viewRef = useRef(null)
      const leaseRef = useRef(null)
      const aliveRef = useRef(true)
      const creatingRef = useRef(false)
      const failedRef = useRef(false)
      const restoreAttemptedRef = useRef(null)
      const restoringRef = useRef(false)
      const copyNoticeTimerRef = useRef(null)

      const destroyGuest = useCallback(() => {
        setCtxMenu(null)
        const view = viewRef.current
        viewRef.current = null
        creatingRef.current = false
        failedRef.current = false
        restoreAttemptedRef.current = null
        restoringRef.current = false
        if (view) {
          try { view.remove() } catch {}
        }
        const held = leaseRef.current
        leaseRef.current = null
        if (held && held.bridge && held.lease) {
          try { Promise.resolve(held.bridge.release(held.lease)).catch(() => {}) } catch {}
        }
      }, [])

      const autoSaveLogin = useCallback((view) => {
        if (view === undefined || view === null || typeof view.executeJavaScript !== 'function') return
        const current = typeof view.getURL === 'function' ? view.getURL() : ''
        if (!isChatUrl(current) || isSignInUrl(current)) return
        Promise.resolve()
          .then(() => view.executeJavaScript(SCRIPT_READ_USER_TOKEN))
          .then((token) => {
            if (!aliveRef.current || viewRef.current !== view) return
            if (typeof token !== 'string' || token.length === 0) return
            const url = typeof view.getURL === 'function' ? view.getURL() : ''
            if (!isChatUrl(url) || isSignInUrl(url)) return
            if (readSavedToken() !== token) writeSavedToken(token)
          })
          .catch(() => {})
      }, [])

      const maybeRestoreLogin = useCallback((view) => {
        if (view === undefined || view === null) return
        if (restoreAttemptedRef.current === view) return
        const current = typeof view.getURL === 'function' ? view.getURL() : ''
        if (!isChatUrl(current)) return
        restoreAttemptedRef.current = view
        if (typeof view.executeJavaScript !== 'function') return
        const token = readSavedToken()
        if (!token) return
        Promise.resolve()
          .then(() => view.executeJavaScript(scriptWriteUserToken(token)))
          .then((ok) => {
            if (!aliveRef.current || viewRef.current !== view) return
            if (ok !== true) return
            // Mark only when the deliberately restored page starts reloading;
            // an ordinary did-stop-loading before this point is not a failure.
            restoringRef.current = true
            try { view.reload() } catch { restoringRef.current = false }
          })
          .catch(() => { restoringRef.current = false })
      }, [])

      const createGuest = useCallback(() => {
        if (!aliveRef.current || viewRef.current || creatingRef.current) return
        const container = containerRef.current
        if (!container) return
        const carrier = globalThis.dshDesktop
        const bridge = carrier && carrier.protocolVersion === 1 && carrier.browser ? carrier.browser : null
        if (!bridge) {
          setError('no-bridge')
          setPhase('error')
          return
        }
        creatingRef.current = true
        setError('')
        setPhase('acquiring')
        Promise.resolve()
          .then(() => bridge.acquire(WORKSPACE_KEY))
          .then((reservation) => {
            if (!aliveRef.current) {
              if (reservation && typeof reservation.lease === 'string') {
                try { Promise.resolve(bridge.release(reservation.lease)).catch(() => {}) } catch {}
              }
              return
            }
            if (!reservation || typeof reservation.lease !== 'string' || typeof reservation.partition !== 'string') {
              throw new Error('bad-reservation')
            }
            const view = document.createElement('webview')
            view.setAttribute('name', reservation.lease)
            view.setAttribute('partition', reservation.partition)
            view.setAttribute('src', 'about:blank#' + reservation.lease)
            view.setAttribute('data-sidebar-browser-frame', 'webview')
            view.setAttribute('allowpopups', '')
            view.setAttribute('aria-label', 'DeepSeek Web Chat')
            Object.assign(view.style, {
              display: 'flex',
              width: '100%',
              height: '100%',
              border: '0',
              background: 'var(--dsw-alias-bg-base, #ffffff)',
            })
            viewRef.current = view
            leaseRef.current = { bridge, lease: reservation.lease }
            failedRef.current = false
            restoreAttemptedRef.current = null
            restoringRef.current = false

            let loadIssued = false
            const currentView = () => viewRef.current === view && aliveRef.current

            view.addEventListener('dom-ready', () => {
              if (!currentView() || loadIssued) return
              loadIssued = true
              setPhase('loading')
              setError('')
              try {
                Promise.resolve(view.loadURL(CHAT_URL)).catch((err) => {
                  if (!currentView()) return
                  failedRef.current = true
                  setError(String(err?.message || err))
                  setPhase('error')
                })
              } catch (err) {
                failedRef.current = true
                setError(String(err?.message || err))
                setPhase('error')
              }
            })
            view.addEventListener('did-start-loading', () => {
              if (!currentView() || failedRef.current) return
              setPhase('loading')
            })
            view.addEventListener('did-stop-loading', () => {
              if (!currentView()) return
              const wasRestoring = restoringRef.current
              restoringRef.current = false
              const url = typeof view.getURL === 'function' ? view.getURL() : ''
              if (wasRestoring && isSignInUrl(url)) {
                clearSavedToken()
              }
              if (!failedRef.current) {
                setPhase('ready')
                setError('')
                if (!(wasRestoring && isSignInUrl(url))) autoSaveLogin(view)
              }
            })
            view.addEventListener('did-fail-load', (event) => {
              if (!currentView()) return
              if (event && event.errorCode === -3) return
              if (event && event.isMainFrame === false) return
              failedRef.current = true
              setError(String((event && event.errorDescription) || ('error ' + (event && event.errorCode))))
              setPhase('error')
            })
            view.addEventListener('did-navigate', () => {
              if (!currentView()) return
              const url = typeof view.getURL === 'function' ? view.getURL() : ''
              if (isSignInUrl(url) && restoreAttemptedRef.current === view && !restoringRef.current) {
                clearSavedToken()
              }
              maybeRestoreLogin(view)
            })
            view.addEventListener('did-navigate-in-page', (event) => {
              if (!currentView()) return
              if (event && event.isMainFrame === false) return
              const url = typeof view.getURL === 'function' ? view.getURL() : ''
              if (isSignInUrl(url) && restoreAttemptedRef.current === view && !restoringRef.current) {
                clearSavedToken()
              }
              autoSaveLogin(view)
            })
            view.addEventListener('render-process-gone', () => {
              if (!currentView()) return
              failedRef.current = true
              setError('crashed')
              setPhase('error')
            })
            view.addEventListener('destroyed', () => {
              if (!currentView()) return
              viewRef.current = null
              failedRef.current = true
              setError('crashed')
              setPhase('error')
            })
            // Electron does not draw a context menu for webview guests by
            // default. Build a small host menu for editable fields / selections
            // and send the editing command to the guest window (view.paste()
            // etc.), keeping the guest's own focus untouched.
            view.addEventListener('context-menu', (event) => {
              if (!currentView()) return
              const params = event && event.params ? event.params : event
              if (!params) return
              const rect = typeof view.getBoundingClientRect === 'function'
                ? view.getBoundingClientRect()
                : { left: 0, top: 0 }
              const pageX = typeof params.x === 'number' ? params.x : 0
              const pageY = typeof params.y === 'number' ? params.y : 0
              const flags = params.editFlags && typeof params.editFlags === 'object' ? params.editFlags : {}
              const editable = params.isEditable === true
              const selectionText = typeof params.selectionText === 'string' ? params.selectionText : ''
              const hasSelection = selectionText.length > 0
              const hasImage = params.mediaType === 'image' || params.hasImageContents === true
              const canCopyImage = hasImage
                && (typeof view.copyImageAt === 'function' || typeof view.executeJavaScript === 'function')
              const winW = globalThis.innerWidth || 1280
              const winH = globalThis.innerHeight || 821
              const menuX = Math.max(8, Math.min(winW - 130, pageX))
              const menuY = Math.max(8, Math.min(winH - 150, pageY))
              if (!editable && !hasSelection && !canCopyImage) return
              // Electron's webview context-menu params x/y are window
              // coordinates; the guest's elementFromPoint wants coordinates
              // relative to the webview's own box.
              setCtxMenu({
                x: menuX,
                y: menuY,
                pageX: Math.max(0, Math.round(pageX - rect.left)),
                pageY: Math.max(0, Math.round(pageY - rect.top)),
                editable,
                // A text selection is enough to copy even when the target
                // isn't an editable element or editFlags.canCopy is stale.
                canCopy: hasSelection || flags.canCopy === true,
                canCopyImage,
                selectionText,
                canCut: flags.canCut !== undefined ? flags.canCut === true : editable && hasSelection,
                canSelectAll: flags.canSelectAll !== undefined ? flags.canSelectAll === true : editable,
              })
            })

            container.appendChild(view)
            setPhase('loading')
          })
          .catch((err) => {
            if (!aliveRef.current) return
            creatingRef.current = false
            setError(String(err?.message || err))
            setPhase('error')
          })
      }, [autoSaveLogin, maybeRestoreLogin])

      useEffect(() => {
        aliveRef.current = true
        return () => {
          aliveRef.current = false
          if (copyNoticeTimerRef.current) {
            clearTimeout(copyNoticeTimerRef.current)
            copyNoticeTimerRef.current = null
          }
          destroyGuest()
        }
      }, [destroyGuest])

      useEffect(() => {
        if (mode === 'chat') createGuest()
      }, [mode, createGuest])

      useEffect(() => {
        if (!ctxMenu) return undefined
        const onKey = (event) => { if (event.key === 'Escape') setCtxMenu(null) }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [ctxMenu])

      const switchMode = (next) => {
        if (next !== 'work' && next !== 'chat') return
        setCtxMenu(null)
        setMode(next)
        persistMode(next)
      }
      const retry = () => {
        destroyGuest()
        setError('')
        setPhase('idle')
        // Recreate immediately; the mode effect will not rerun because mode
        // did not change.
        createGuest()
      }
      const showCopyNotice = (text) => {
        setCopyNotice(text)
        if (copyNoticeTimerRef.current) clearTimeout(copyNoticeTimerRef.current)
        copyNoticeTimerRef.current = setTimeout(() => {
          copyNoticeTimerRef.current = null
          setCopyNotice('')
        }, 2600)
      }

      const runViewAction = async (action, menu) => {
        setCtxMenu(null)
        const view = viewRef.current
        if (!view) return
        if (action === 'copyImage' && menu) {
          try {
            if (typeof view.copyImageAt === 'function') {
              view.copyImageAt(menu.pageX, menu.pageY)
              showCopyNotice(t('imageCopied'))
              return
            }
            if (typeof view.executeJavaScript !== 'function') return
            // This Electron webview build exposes no copyImageAt() DOM method.
            // Copy from the guest page instead: find the image at the guest
            // point, fetch its bytes, turn them into PNG, and return a data
            // URL. The host renderer then writes the PNG through its own
            // Clipboard API: the guest document's clipboard-write permission
            // is denied in current DSH/Electron builds.
            const x = Number(menu.pageX) || 0
            const y = Number(menu.pageY) || 0
            const script = [
              '(async () => { try {',
              'const x = ' + x + '; const y = ' + y + ';',
              'let img = null;',
              'const raw = document.elementFromPoint(x, y);',
              'if (raw) { img = raw.tagName === "IMG" ? raw : (raw.closest ? raw.closest("img") : null); }',
              'if (!img) { for (const candidate of Array.from(document.images || [])) { const rect = candidate.getBoundingClientRect(); if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom && rect.width > 0 && rect.height > 0) { img = candidate; break; } } }',
              'if (!img) return { ok: false, error: "no image at point" };',
              'const src = img.currentSrc || img.src; if (!src) return { ok: false, error: "image has no source" };',
              // Reloaded conversations serve images from the cross-origin
              // files.deepseeksvc.com CDN. Its signed URL is readable with
              // anonymous CORS, but a credentialed fetch fails CORS. Try
              // anonymous first, then credentialed for same-origin images.
              'let response = null; let lastError = "";',
              'for (const credentials of ["omit", "include"]) { try { const r = await fetch(src, { credentials }); if (r.ok) { response = r; break; } lastError = "fetch " + r.status; } catch (e) { lastError = String((e && e.message) || e); } }',
              'if (!response) return { ok: false, error: lastError || "fetch failed" };',
              'const blob = await response.blob();',
              'let png = blob;',
              'if (blob.type !== "image/png") { const bitmap = await createImageBitmap(blob); const canvas = new OffscreenCanvas(bitmap.width, bitmap.height); const context = canvas.getContext("2d"); context.drawImage(bitmap, 0, 0); png = await canvas.convertToBlob({ type: "image/png" }); }',
              'const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result || "")); reader.onerror = () => reject(reader.error || new Error("image read failed")); reader.readAsDataURL(png); });',
              'return { ok: true, dataUrl, width: img.naturalWidth, height: img.naturalHeight, type: blob.type };',
              '} catch (error) { return { ok: false, error: String((error && error.message) || error) }; } })()',
            ].join('')
            const result = await view.executeJavaScript(script, true)
            if (!result || !result.ok) throw new Error(String((result && result.error) || 'unknown'))
            const clipboard = globalThis.navigator && globalThis.navigator.clipboard
            if (!clipboard || typeof clipboard.write !== 'function' || typeof globalThis.ClipboardItem !== 'function') {
              throw new Error('clipboard image write unavailable')
            }
            const pngBlob = await (await fetch(result.dataUrl)).blob()
            try { globalThis.focus() } catch {}
            await clipboard.write([new globalThis.ClipboardItem({ 'image/png': pngBlob })])
            showCopyNotice(t('imageCopied'))
          } catch (err) {
            showCopyNotice(t('copyImageFailed', { message: String((err && err.message) || err) }))
          }
          return
        }
        if (action === 'copy' && menu && typeof menu.selectionText === 'string' && menu.selectionText.length > 0) {
          // The host menu button may take focus from the guest, and a
          // non-editable selection can lose the webContents copy target.
          // Write the captured selection text from the host first; fall back
          // to the guest copy command for environments that deny that API.
          let copied = false
          try {
            const clipboard = globalThis.navigator && globalThis.navigator.clipboard
            if (clipboard && typeof clipboard.writeText === 'function') {
              await clipboard.writeText(menu.selectionText)
              copied = true
            }
          } catch {}
          if (!copied) {
            try {
              if (typeof view.focus === 'function') view.focus()
              if (typeof view.copy === 'function') view.copy()
            } catch {}
          }
          return
        }
        const command = () => {
          try {
            // The host menu button has focus right now; return focus to the
            // guest before sending the editing command, otherwise
            // webContents.paste() has no focused editable target.
            if ((action === 'paste' || action === 'cut' || action === 'selectAll')
              && typeof view.focus === 'function') {
              try { view.focus() } catch {}
            }
            if (action === 'paste') {
              if (typeof view.paste === 'function') view.paste()
            } else if (action === 'copy') {
              if (typeof view.copy === 'function') view.copy()
            } else if (action === 'cut') {
              if (typeof view.cut === 'function') view.cut()
            } else if (action === 'selectAll') {
              if (typeof view.selectAll === 'function') view.selectAll()
            }
          } catch {}
        }
        // The right-click may not have focused the editable element yet.
        // Focus the element under the pointer inside the guest, then send the
        // editing command directly to that guest webContents.
        if ((action === 'paste' || action === 'cut' || action === 'selectAll')
          && menu && typeof view.executeJavaScript === 'function') {
          const x = menu.pageX
          const y = menu.pageY
          const script = '(() => { try { const raw = document.elementFromPoint(' + x + ', ' + y + '); ' +
            'const el = raw && raw.closest ? raw.closest(\'textarea, input, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]\') : null; ' +
            'if (el) { el.focus(); return true; } } catch (e) {} return false; })()'
          Promise.resolve()
            .then(() => view.executeJavaScript(script))
            .catch(() => {})
            .then(command)
          return
        }
        command()
      }

      const showChat = mode === 'chat'
      const chatLayerStyle = {
        ...chatLayerBaseStyle,
        opacity: showChat ? 1 : 0,
        visibility: showChat ? 'visible' : 'hidden',
        pointerEvents: showChat ? 'auto' : 'none',
      }

      const menuItems = []
      if (ctxMenu) {
        if (ctxMenu.editable) menuItems.push({ id: 'paste', label: t('paste') })
        if (ctxMenu.canCopy) menuItems.push({ id: 'copy', label: t('copy') })
        if (ctxMenu.canCopyImage) menuItems.push({ id: 'copyImage', label: t('copyImage') })
        if (ctxMenu.canCut) menuItems.push({ id: 'cut', label: t('cut') })
        if (ctxMenu.canSelectAll) menuItems.push({ id: 'selectAll', label: t('selectAll') })
      }

      let maskContent = null
      if (showChat && phase !== 'ready') {
        if (phase === 'error') {
          const message = error === 'no-bridge'
            ? t('noBridge')
            : error === 'crashed'
              ? t('crashed')
              : error === 'bad-reservation'
                ? t('badReservation')
                : t('failed', { message: error || 'unknown' })
          maskContent = h('div', { style: errorCardStyle },
            h('div', { role: 'alert' }, message),
            error === 'no-bridge'
              ? null
              : h('button', { type: 'button', style: retryStyle, onClick: retry }, t('retry')),
          )
        } else {
          maskContent = h('div', null, phase === 'acquiring' || phase === 'idle' ? t('initializing') : t('loading'))
        }
      }

      return h('div', { style: rootStyle, 'data-work-chat-root': '' },
        h('div', { 'data-work-chat-layer': showChat ? 'visible' : 'hidden', style: chatLayerStyle },
          h('div', {
            ref: containerRef,
            style: { position: 'absolute', inset: 0 },
          }),
          maskContent ? h('div', { 'data-work-chat-mask': '', style: maskStyle }, maskContent) : null,
        ),
        h('div', { role: 'group', 'aria-label': t('chatHint'), 'data-work-chat-toggle': '', style: barStyle },
          h('button', {
            type: 'button',
            style: tabStyle(mode === 'work'),
            title: t('workHint'),
            'aria-pressed': mode === 'work',
            onClick: () => switchMode('work'),
          }, t('work')),
          h('button', {
            type: 'button',
            style: tabStyle(mode === 'chat'),
            title: t('chatHint'),
            'aria-pressed': mode === 'chat',
            onClick: () => switchMode('chat'),
          }, t('chat')),
        ),
        copyNotice ? h('div', {
          'data-work-chat-copy-notice': '',
          role: 'status',
          style: {
            position: 'fixed', left: '50%', bottom: 96, transform: 'translateX(-50%)',
            zIndex: 200, maxWidth: 560,
            padding: '6px 12px', borderRadius: 8, background: 'rgba(24,24,27,.92)', color: '#fff',
            fontSize: 12, lineHeight: 1.5, whiteSpace: 'normal', wordBreak: 'break-word', pointerEvents: 'none',
          },
        }, copyNotice) : null,
        ctxMenu && menuItems.length > 0 ? h('div', {
          key: 'ctx-backdrop',
          style: { position: 'fixed', inset: 0, zIndex: 90, pointerEvents: 'auto', background: 'transparent' },
          onMouseDown: (event) => { event.preventDefault(); setCtxMenu(null) },
          onContextMenu: (event) => { event.preventDefault(); setCtxMenu(null) },
        }) : null,
        ctxMenu && menuItems.length > 0 ? h('div', {
          key: 'ctx-menu',
          role: 'menu',
          'data-work-chat-context-menu': '',
          style: {
            position: 'fixed',
            left: ctxMenu.x,
            top: ctxMenu.y,
            zIndex: 100,
            minWidth: 116,
            padding: 4,
            boxSizing: 'border-box',
            borderRadius: 8,
            background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
            border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
            boxShadow: '0 6px 20px rgba(0,0,0,.18)',
            pointerEvents: 'auto',
            fontFamily: 'inherit',
            WebkitAppRegion: 'no-drag',
          },
          onMouseDown: (event) => event.preventDefault(),
          onContextMenu: (event) => event.preventDefault(),
        }, menuItems.map((item) => h('button', {
          key: item.id,
          type: 'button',
          role: 'menuitem',
          style: menuItemStyle(),
          onMouseDown: (event) => { event.preventDefault(); event.stopPropagation() },
          onClick: (event) => { event.preventDefault(); event.stopPropagation(); runViewAction(item.id, ctxMenu) },
          onMouseEnter: (event) => { event.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.06))' },
          onMouseLeave: (event) => { event.currentTarget.style.background = 'transparent' },
        }, item.label))) : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        // Third-party @starplume/dsh-chat-mode is removed; drop its leftover
        // localStorage (including any saved plaintext web login copy) once.
        ctx.effect(() => {
          try {
            const store = globalThis.localStorage
            if (!store) return
            const drop = []
            for (let i = 0; i < store.length; i += 1) {
              const key = store.key(i)
              if (typeof key === 'string' && (key.startsWith('dsh-chat-mode:') || key.startsWith('dsh-webview-spike:'))) drop.push(key)
            }
            for (const key of drop) store.removeItem(key)
          } catch {}
        }, 'dsh-work-chat: remove third-party leftovers')
        ctx.effect(() => ctx.locale.register(NS, {
          zh,
          en,
          ja: en,
          es: en,
          fr: en,
          de: en,
          ru: en,
          pt: en,
        }), 'dsh-work-chat: locale')
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'work-chat',
          order: 60,
          locale: NS,
        }, WorkChatRoot)), 'dsh-work-chat: overlay')
      },
    }
  },
})
