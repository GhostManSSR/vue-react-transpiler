import React from 'react'
import { createRoot } from 'react-dom/client'
import UserProfile from './generated/UserProfile'

function App() {
    return (
        <main>
            <h1>Vue to React</h1>
            <UserProfile userId={1} onLoaded={() => console.log('Loaded')} />
        </main>
    )
}

createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>,
)
