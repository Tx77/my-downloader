import { useEffect, useState, JSX } from 'react'
import { Minus, Square, Copy, X } from 'lucide-react'
import './WindowTitleBar.css'

interface WindowTitleBarProps {
  version?: string
  statusText?: string
  isBusy?: boolean
}

function formatClock(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

export function WindowTitleBar({
  version = 'v1.5.9-SYS',
  statusText = 'OPERATIONAL',
  isBusy = false
}: WindowTitleBarProps): JSX.Element {
  const [isMaximized, setIsMaximized] = useState(false)
  const [clock, setClock] = useState(() => formatClock(new Date()))

  useEffect(() => {
    window.electron.windowIsMaximized?.().then(setIsMaximized).catch(() => {})
    const unsubscribe = window.electron.onWindowMaximizedChange?.((max) => {
      setIsMaximized(max)
    })
    const timer = setInterval(() => {
      setClock(formatClock(new Date()))
    }, 1000)
    return () => {
      unsubscribe?.()
      clearInterval(timer)
    }
  }, [])

  const handleMinimize = () => {
    window.electron.windowMinimize?.()
  }

  const handleToggleMaximize = () => {
    window.electron.windowToggleMaximize?.().then((max) => {
      if (typeof max === 'boolean') setIsMaximized(max)
    })
  }

  const handleClose = () => {
    window.electron.windowClose?.()
  }

  return (
    <div className="m-titlebar" onDoubleClick={handleToggleMaximize}>
      <div className="m-titlebar-left">
        <span className={`m-titlebar-led ${isBusy ? 'busy' : ''}`} />
        <svg className="m-titlebar-emblem" viewBox="0 0 16 16" aria-hidden="true">
          <polygon points="0,0 11,0 16,5 16,16 5,16 0,11" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <polygon points="4,4 12,4 12,12 4,12" fill="currentColor" />
        </svg>
        <span className="m-titlebar-brand">DOWNLOADER PRO</span>
        <span className="m-titlebar-sep">//</span>
        <span className="m-titlebar-sub">VIDEO WORKBENCH</span>
        <span className="m-titlebar-sep">//</span>
        <span className="m-titlebar-ver">{version}</span>
      </div>

      <div className="m-titlebar-right">
        <span className="m-titlebar-status">MODE: {statusText}</span>
        <span className="m-titlebar-hatch" aria-hidden="true" />
        <span className="m-titlebar-clock mono">{clock} LOC</span>

        <div className="m-win-controls">
          <button
            type="button"
            className="m-win-btn"
            onClick={handleMinimize}
            title="最小化"
            aria-label="Minimize"
          >
            <Minus size={12} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            className="m-win-btn"
            onClick={handleToggleMaximize}
            title={isMaximized ? '还原' : '最大化'}
            aria-label={isMaximized ? 'Restore' : 'Maximize'}
          >
            {isMaximized ? (
              <Copy size={11} strokeWidth={1.8} />
            ) : (
              <Square size={10} strokeWidth={1.8} />
            )}
          </button>
          <button
            type="button"
            className="m-win-btn close"
            onClick={handleClose}
            title="关闭"
            aria-label="Close"
          >
            <X size={13} strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </div>
  )
}
