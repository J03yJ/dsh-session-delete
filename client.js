/*
 * DSH Session Delete
 * Copyright (C) 2026 JoeyJ
 * SPDX-License-Identifier: GPL-3.0-only
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-session-delete',
  factory(require) {
    const React = require('react')
    const { createElement: h, useCallback, useEffect, useRef, useState } = React
    const NS = 'sessionDelete'

    const en = {
      'menu.delete': 'Delete conversation',
      'menu.deleteHeader': 'Delete conversation',
      'dialog.title': 'Delete this conversation?',
      'dialog.description': '“{title}” and its entire history will be permanently deleted from this device, including any subagent conversations it created.',
      'dialog.note': 'This cannot be undone. Work running in this conversation is stopped first.',
      'dialog.cancel': 'Cancel',
      'dialog.confirm': 'Delete permanently',
      'dialog.deleting': 'Deleting…',
      'dialog.failed': 'Could not delete the conversation: {message}',
      'toast.deleted': 'Conversation permanently deleted.',
      'toast.failed': 'Could not delete the conversation.',
      'untitled': 'Untitled conversation',
    }

    const zh = {
      'menu.delete': '删除对话',
      'menu.deleteHeader': '删除对话',
      'dialog.title': '永久删除此对话？',
      'dialog.description': '“{title}”及其全部历史将从本机永久删除，包括它创建的所有子代理对话。',
      'dialog.note': '此操作无法撤销。对话中正在运行的工作会先被停止。',
      'dialog.cancel': '取消',
      'dialog.confirm': '永久删除',
      'dialog.deleting': '正在删除…',
      'dialog.failed': '无法删除对话：{message}',
      'toast.deleted': '对话已永久删除。',
      'toast.failed': '无法删除对话。',
      'untitled': '未命名对话',
    }

    const CSS = `
.ssd-overlay{position:fixed;inset:0;z-index:2000;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.24));box-sizing:border-box}
.ssd-dialog{width:min(440px,100%);box-sizing:border-box;padding:20px;border-radius:12px;background:var(--dsw-alias-bg-layer-2,#fff);color:var(--dsw-alias-label-primary,#111);border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));box-shadow:0 18px 56px rgba(0,0,0,.22);font-family:var(--dsw-font-family,system-ui,-apple-system,"Segoe UI",sans-serif);font-size:14px;line-height:1.5}
.ssd-title{margin:0 0 8px;font-size:16px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-primary,#111)}
.ssd-description{margin:0;color:var(--dsw-alias-label-secondary,#444)}
.ssd-note{margin:10px 0 0;font-size:13px;color:var(--dsw-alias-label-tertiary,#777)}
.ssd-error{margin:12px 0 0;padding:8px 10px;border-radius:8px;font-size:13px;color:var(--dsw-alias-state-error-primary,#dc2626);background:var(--dsw-static-red-600-a08,rgba(236,19,19,.08));overflow-wrap:anywhere}
.ssd-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:20px}
.ssd-button{height:32px;padding:0 14px;border-radius:8px;border:1px solid transparent;font:inherit;font-size:13px;font-weight:500;cursor:pointer;white-space:nowrap}
.ssd-button:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:2px}
.ssd-button:disabled{opacity:.55;cursor:default}
.ssd-cancel{color:var(--dsw-alias-label-primary,#111);background:var(--dsw-alias-button-floating-fill,#fff);border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.12))}
.ssd-cancel:hover:not(:disabled){background:var(--dsw-alias-button-floating-hover,#f5f5f5)}
.ssd-danger{color:var(--dsw-alias-label-on-color,#fff);background:var(--dsw-alias-state-error-primary,#dc2626);border-color:transparent}
.ssd-danger:hover:not(:disabled){filter:brightness(.94)}
@media (max-width: 480px){.ssd-actions{flex-direction:column-reverse}.ssd-button{width:100%}}
`

    /**
     * @returns a tiny external store holding the one pending confirmation.
     */
    function createStore() {
      let state = { open: false, sessionId: null, title: '', busy: false, error: null }
      const listeners = new Set()
      return {
        get: () => state,
        set: patch => {
          state = { ...state, ...patch }
          for (const listener of [...listeners]) listener()
        },
        subscribe: listener => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      }
    }

    /** @param store - confirmation store. @returns the current state, re-rendering on updates. */
    function useStore(store) {
      const [state, setState] = useState(store.get)
      useEffect(() => store.subscribe(() => { setState(store.get()) }), [store])
      return state
    }

    /**
     * Root overlay confirmation. Rendered only while a deletion is pending.
     * @param props - localized `t`, the confirmation store, and the bound confirm action.
     */
    function DeleteDialog({ t, store, confirm }) {
      const state = useStore(store)
      const cancelRef = useRef(null)
      const restoreRef = useRef(null)

      const close = useCallback(() => {
        if (store.get().busy) return
        store.set({ open: false, sessionId: null, title: '', busy: false, error: null })
      }, [store])

      useEffect(() => {
        if (!state.open) return undefined
        restoreRef.current = document.activeElement
        const frame = requestAnimationFrame(() => { cancelRef.current?.focus() })
        return () => {
          cancelAnimationFrame(frame)
          const previous = restoreRef.current
          if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
        }
      }, [state.open])

      useEffect(() => {
        if (!state.open) return undefined
        const onKeyDown = event => {
          if (event.key !== 'Escape') return
          if (store.get().busy) return
          event.preventDefault()
          event.stopPropagation()
          close()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => { window.removeEventListener('keydown', onKeyDown, true) }
      }, [state.open, close, store])

      if (!state.open) return null

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', {
          className: 'ssd-overlay',
          onMouseDown: event => {
            if (event.target === event.currentTarget) close()
          },
        },
          h('div', {
            className: 'ssd-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'ssd-dialog-title',
            'aria-describedby': 'ssd-dialog-description',
            onMouseDown: event => { event.stopPropagation() },
          },
            h('h2', { className: 'ssd-title', id: 'ssd-dialog-title' }, t('dialog.title')),
            h('p', { className: 'ssd-description', id: 'ssd-dialog-description' },
              t('dialog.description', { title: state.title || t('untitled') })),
            h('p', { className: 'ssd-note' }, t('dialog.note')),
            state.error === null ? null : h('div', { className: 'ssd-error', role: 'alert' },
              t('dialog.failed', { message: state.error })),
            h('div', { className: 'ssd-actions' },
              h('button', {
                ref: cancelRef,
                type: 'button',
                className: 'ssd-button ssd-cancel',
                disabled: state.busy,
                onClick: close,
              }, t('dialog.cancel')),
              h('button', {
                type: 'button',
                className: 'ssd-button ssd-danger',
                disabled: state.busy,
                onClick: confirm,
              }, state.busy ? t('dialog.deleting') : t('dialog.confirm')),
            ),
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'locale', 'contextMenus'],
      apply(ctx) {
        const store = createStore()
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'session-delete: dictionaries')
        const t = ctx.locale.bind(NS)

        /** @param sessionId - row or header Session id. @returns a display title when the catalog has one. */
        const titleOf = sessionId => {
          const sessions = ctx.get('sessions')
          const list = sessions?.list?.getSnapshot?.()
          const row = list?.byId?.[sessionId]
          return row?.displayTitle || row?.title || ''
        }

        /** @returns whether the main conversation view currently retains this Session. */
        const isMainViewOpen = sessionId => {
          const sessions = ctx.get('sessions')
          const row = sessions?.list?.getSnapshot?.()?.byId?.[sessionId]
          return row !== undefined && (row.retainedBy?.mainView ?? 0) > 0
        }

        const requestDelete = (sessionId, displayTitle) => {
          if (typeof sessionId !== 'string' || sessionId.length === 0) return
          store.set({
            open: true,
            sessionId,
            title: displayTitle || titleOf(sessionId) || t('untitled'),
            busy: false,
            error: null,
          })
        }

        const performDelete = async () => {
          const current = store.get()
          if (!current.open || current.busy || typeof current.sessionId !== 'string') return
          store.set({ busy: true, error: null })
          try {
            const response = await fetch('/api/session-delete', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sessionId: current.sessionId }),
            })
            const data = await response.json().catch(() => null)
            if (!response.ok || data?.ok !== true) {
              const message = data?.message || data?.error || `HTTP ${response.status}`
              throw new Error(String(message))
            }
            const wasOpen = isMainViewOpen(current.sessionId)
            store.set({ open: false, sessionId: null, title: '', busy: false, error: null })
            ctx.contextMenus.notify(t('toast.deleted'), true)
            if (wasOpen) {
              const ui = ctx.get('uiWorkspace')
              if (ui !== undefined && typeof ui.startSession === 'function') {
                try { ui.startSession() } catch { /* keep the refresh below as the recovery */ }
              }
            }
            const sessions = ctx.get('sessions')
            if (sessions !== undefined && typeof sessions.refresh === 'function') {
              // The deletion already succeeded; a list refresh failure must not
              // turn it into a visible failure.
              try { await sessions.refresh() } catch { /* the next list refresh reconciles */ }
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            store.set({ busy: false, error: message })
            ctx.contextMenus.notify(t('toast.failed'), false)
          }
        }

        ctx.effect(() => ctx.contextMenus.register({
          id: 'session-delete.row',
          target: 'session',
          order: 700,
          observe: () => [ctx.locale],
          resolve: target => [{
            id: 'delete',
            label: t('menu.delete'),
            danger: true,
            separatorBefore: true,
            failureLabel: t('toast.failed'),
            run: () => { requestDelete(target.sessionId, target.displayTitle) },
          }],
        }), 'session-delete: Session row action')

        ctx.effect(() => ctx.contextMenus.register({
          id: 'session-delete.header',
          target: 'sessionHeader',
          order: 700,
          observe: () => [ctx.locale],
          resolve: target => [{
            id: 'delete',
            label: t('menu.deleteHeader'),
            danger: true,
            separatorBefore: true,
            failureLabel: t('toast.failed'),
            run: () => { requestDelete(target.sessionId, titleOf(target.sessionId)) },
          }],
        }), 'session-delete: conversation header action')

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'session-delete.dialog',
          locale: NS,
          inject: () => ({ store, confirm: performDelete }),
        }, DeleteDialog))
      },
    }
  },
})
