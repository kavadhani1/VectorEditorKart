import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './App.css'
import { initRestrictionEnzymes } from './utils/initEnzymes.js'

// Initialize the 3,700+ restriction enzymes database globally
initRestrictionEnzymes();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
