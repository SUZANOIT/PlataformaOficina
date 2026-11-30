import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { authStorage } from './utils/auth'

// Antes do primeiro render: sessão de visualização do portal recebida pela URL
authStorage.initImpersonation()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
