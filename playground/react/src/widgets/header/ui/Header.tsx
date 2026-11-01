interface HeaderProps {
    isAuthenticated: boolean
    onLogin: () => void
    onLogout: () => void
}

export default function Header({ isAuthenticated, onLogin, onLogout }: HeaderProps) {
    return (
        <header className="site-header">
            <a className="brand" href="/" aria-label="Forma home">
                <span className="brand-mark">f</span>
                forma
            </a>
            <div className="header-actions">
                <span className="header-caption">A calmer way to get things done</span>
                {isAuthenticated ? (
                    <button className="button-quiet" onClick={onLogout}>Sign out</button>
                ) : (
                    <button className="button-primary" onClick={onLogin}>Sign in</button>
                )}
            </div>
        </header>
    )
}
