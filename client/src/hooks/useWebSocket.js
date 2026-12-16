import { useEffect, useRef } from 'react'

export function useWebSocket(onMessage) {
  const onMessageRef = useRef(onMessage)
  onMessageRef.current = onMessage

  useEffect(() => {
    let stopped = false
    let timer = null
    let ws = null

    function connect() {
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      ws = new WebSocket(`${protocol}//${location.host}/ws`)

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data)
          onMessageRef.current(data)
        } catch (e) {
          console.error('WS parse error:', e)
        }
      }

      // Reconnect after 3s, but never once the component that asked for the
      // connection is gone: after a log out nothing may keep knocking on /ws.
      ws.onclose = () => {
        ws = null
        if (!stopped) timer = setTimeout(connect, 3000)
      }

      ws.onerror = () => ws.close()
    }

    connect()
    return () => {
      stopped = true
      clearTimeout(timer)
      ws?.close()
    }
  }, [])
}
