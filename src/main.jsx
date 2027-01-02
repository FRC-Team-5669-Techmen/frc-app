import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './theme.css'
import './App.css'
import './plate.css'
import { APP_PLATE } from './plate.js'
import App from './App.jsx'

// The plate's one switch (src/plate.js): every rule in plate.css is keyed on
// this class on <html>, so an empty constant leaves the app exactly as it was.
if (APP_PLATE) document.documentElement.classList.add(APP_PLATE)

// A phone keyboard can shrink the visual viewport after focus. Browsers
// sometimes leave the caret visible but the rest of the field behind it.
if (window.matchMedia?.('(pointer: coarse)').matches && window.visualViewport) {
  const revealField = () => requestAnimationFrame(() => {
    const field = document.activeElement
    if (!field?.matches('input:not([type=checkbox],[type=radio]),textarea,select')) return
    const box = field.getBoundingClientRect()
    const view = window.visualViewport
    if (box.height > 0 && box.height <= view.height &&
        (box.top < view.offsetTop || box.bottom > view.offsetTop + view.height)) {
      field.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    }
  })
  document.addEventListener('focusin', revealField)
  window.visualViewport.addEventListener('resize', revealField)
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>
)
