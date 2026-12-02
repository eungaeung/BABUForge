import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import 'pretendard/dist/web/variable/pretendardvariable.css'
import './styles.css'
import './layout.css'

// Thumbnails: mark images that arrived (or failed) so the loading shimmer behind them stops.
const markLoaded = (e: Event): void => {
  if (e.target instanceof HTMLImageElement) e.target.classList.add('loaded')
}
document.addEventListener('load', markLoaded, true)
document.addEventListener('error', markLoaded, true)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
