import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import './index.css'
import Landing from './pages/Landing'
import Entrar from './pages/Entrar'
import Privacidade from './pages/Privacidade'
import Tracking from './pages/Tracking'
import DriverApp from './pages/driver/DriverApp'
import BusinessApp from './pages/business/BusinessApp'
import AdminApp from './pages/admin/AdminApp'
import { isDemo } from './lib/supabase'
import { initRemote } from './lib/remote'
import { initNativeShell, isNative } from './lib/native'

if (!isDemo) initRemote()
void initNativeShell()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/entrar" element={<Entrar />} />
        <Route path="/privacidade" element={<Privacidade />} />
        <Route path="/rastreio/:token" element={<Tracking />} />
        <Route path="/entregador/*" element={<DriverApp />} />
        <Route path="/estabelecimento/*" element={<BusinessApp />} />
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
)

if (!isNative() && 'serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js')
}
