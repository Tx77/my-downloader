import { useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2 } from 'lucide-react'
import './index.css'

/** 退出动画时长，必须与 index.css 里 .toast-exit 的 animation-duration 一致 */
const EXIT_MS = 220

export const Toast = ({ show, message, type, id, onClose }: any) => {
  // onClose 用 ref 保存最新值：父组件每次渲染都会传入新的箭头函数，
  // 一旦把它放进 effect 依赖，计时器就会被不断重置，
  // 下载过程中进度事件频繁刷新页面时 toast 将永远不消失。
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  // 自动关闭
  useEffect(() => {
    if (!show) return undefined
    const timer = setTimeout(() => onCloseRef.current?.(), 3000)
    return () => clearTimeout(timer)
  }, [show, message, type, id])

  // show 变 false 后不能立刻卸载，否则没有时间播放退出动画：
  // 先挂上 closing 让它往上淡出，动画结束再真正移除。
  const [closing, setClosing] = useState(false)
  const prevShow = useRef(show)

  useEffect(() => {
    const was = prevShow.current
    prevShow.current = show

    if (show) {
      setClosing(false)
      return undefined
    }
    if (!was) return undefined

    setClosing(true)
    const timer = setTimeout(() => setClosing(false), EXIT_MS)
    return () => clearTimeout(timer)
  }, [show])

  if (!show && !closing) return null

  return (
    <div className={`toast-container ${type} ${closing ? 'toast-exit' : 'toast-enter'}`}>
      {type === 'success' ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
      <span>{message}</span>
    </div>
  )
}
