import { useEffect, useState } from 'react'
import AuthDialog from '../features/auth/ui/AuthDialog'
import {
    transitionAuthState,
    type AuthCommand,
    type AuthState,
} from '../entities/session/model/authState'
import Footer from '../widgets/footer/ui/Footer'
import Header from '../widgets/header/ui/Header'
import HomePage from '../pages/home/ui/HomePage'
import WelcomePage from '../pages/welcome/ui/WelcomePage'
import { useAppRouter } from './router'

export default function App() {
    const [path, navigate] = useAppRouter()
    const [authState, setAuthState] = useState<AuthState>('anonymous')
    const [dialogOpen, setDialogOpen] = useState(true)
    const [email, setEmail] = useState('demo@forma.app')
    const [password, setPassword] = useState('formademo')
    const [validationMessage, setValidationMessage] = useState('')

    const dispatchAuthCommand = (command: AuthCommand) => {
        setAuthState((current) => transitionAuthState(current, command))
        setDialogOpen(command.type === 'logout')
        navigate(command.type === 'logout' ? '/' : '/home')
    }

    const authenticate = () => {
        const nextState = transitionAuthState(authState, {
            type: 'authenticate',
            credentials: { email, password },
        })
        if (nextState !== 'authenticated') {
            setValidationMessage('Those demo credentials do not match. Try the details below.')
            return
        }
        setAuthState(nextState)
        setDialogOpen(false)
        setValidationMessage('')
        navigate('/home')
    }

    const isAuthenticated = authState === 'authenticated'

    useEffect(() => {
        if (isAuthenticated && path !== '/home') {
            navigate('/home')
        } else if (!isAuthenticated && path !== '/') {
            navigate('/')
        }
    }, [isAuthenticated, path, navigate])

    return (
        <div className="app-shell">
            <Header
                isAuthenticated={isAuthenticated}
                onLogin={() => setDialogOpen(true)}
                onLogout={() => dispatchAuthCommand({ type: 'logout' })}
            />
            {isAuthenticated && path === '/home' ? (
                <HomePage onLogout={() => dispatchAuthCommand({ type: 'logout' })} />
            ) : (
                <WelcomePage onLogin={() => setDialogOpen(true)} />
            )}
            <Footer />
            <AuthDialog
                isOpen={dialogOpen && !isAuthenticated}
                email={email}
                password={password}
                validationMessage={validationMessage}
                onEmailInput={(value) => {
                    setEmail(value)
                    setValidationMessage('')
                }}
                onPasswordInput={(value) => {
                    setPassword(value)
                    setValidationMessage('')
                }}
                onAuthenticate={authenticate}
                onClose={() => setDialogOpen(false)}
            />
        </div>
    )
}
