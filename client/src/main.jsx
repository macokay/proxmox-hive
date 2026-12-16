import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'

// Any API call that comes back 401 means the session ended: tell the app, which shows the login.
const nativeFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const res = await nativeFetch(input, init)
  const url = typeof input === 'string' ? input : input.url
  if (res.status === 401 && url.startsWith('/api/') && !url.startsWith('/api/auth/')) {
    window.dispatchEvent(new Event('hive:unauthorized'))
  }
  return res
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
