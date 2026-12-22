import { App } from "./App"
import { createRoot } from 'react-dom/client'
import '@fontsource/familjen-grotesk/latin-700.css'
import '@fontsource/atkinson-hyperlegible-next/latin-400.css'
import '@fontsource/atkinson-hyperlegible-next/latin-600.css'
import './style.css'

createRoot(document.getElementById('root')!).render(<App/>)
