import { useState } from 'react'
import { Key, ChevronRight, QrCode, Copy, LogOut, Eye, EyeOff, ShieldCheck } from 'lucide-react'

interface CookieManagerProps {
  sessData: string
  setSessData: (v: string) => void
  handleLogin: () => void
  showToastMsg: (msg: string, type?: 'success' | 'error') => void
  defaultExpanded?: boolean
}

export const CookieManager = ({
  sessData,
  setSessData,
  handleLogin,
  showToastMsg,
  defaultExpanded = false
}: CookieManagerProps) => {
  const [showCookie, setShowCookie] = useState(defaultExpanded)
  const [showPassword, setShowPassword] = useState(false)

  const handleLogout = () => {
    setSessData('')
    // @ts-ignore
    window.electron.setCookie('')
    showToastMsg('已清除 Cookie')
  }

  const copyCookie = () => {
    if (!sessData) return
    navigator.clipboard.writeText(sessData)
    showToastMsg('Cookie 已复制到剪贴板')
  }

  return (
    <div className={`cookie-card ${sessData ? 'active' : ''}`}>
      <div className="cookie-header" onClick={() => setShowCookie(!showCookie)}>
        <div className="cookie-status">
          {sessData ? (
            <ShieldCheck size={15} className="cookie-icon active" />
          ) : (
            <Key size={15} className="cookie-icon" />
          )}
          <span className="cookie-title">
            {sessData ? 'B站大会员已授权' : 'B站大会员授权 (Cookie)'}
          </span>
          <span className={`hud-pill ${sessData ? 'accent' : ''}`}>
            {sessData ? 'ACTIVE' : 'OPTIONAL'}
          </span>
        </div>
        <ChevronRight
          size={14}
          className="cookie-chevron"
          style={{ transform: showCookie ? 'rotate(90deg)' : 'none' }}
        />
      </div>

      {showCookie && (
        <div className="cookie-body">
          {!sessData ? (
            <button type="button" onClick={handleLogin} className="cookie-qr-btn">
              <QrCode size={15} />
              <span>扫码一键获取 B站 Cookie</span>
            </button>
          ) : (
            <div className="cookie-active-row">
              <div className="cookie-token-preview mono">
                {sessData.substring(0, 44)}...
              </div>
              <button type="button" onClick={copyCookie} className="hud-icon-btn" title="复制 Cookie">
                <Copy size={14} />
              </button>
              <button type="button" onClick={handleLogout} className="hud-icon-btn danger" title="清除 Cookie">
                <LogOut size={14} />
              </button>
            </div>
          )}

          <div className="cookie-manual-row">
            <span className="hud-label">MANUAL</span>
            <div className="cookie-input-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                className="styled-input cookie-input"
                placeholder="SESSDATA=..."
                value={sessData}
                onChange={(e) => {
                  setSessData(e.target.value)
                  // @ts-ignore
                  window.electron.setCookie(e.target.value)
                }}
              />
              <button
                type="button"
                className="cookie-eye-btn"
                onClick={() => setShowPassword(!showPassword)}
                title={showPassword ? '隐藏' : '显示'}
              >
                {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
