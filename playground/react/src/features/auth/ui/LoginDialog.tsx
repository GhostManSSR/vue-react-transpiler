interface LoginDialogProps {
    isOpen: boolean
    email: string
    password: string
    validationMessage: string
    onEmailInput: (value: string) => void
    onPasswordInput: (value: string) => void
    onAuthenticate: () => void
    onClose: () => void
}

export default function LoginDialog({
    isOpen,
    email,
    password,
    validationMessage,
    onEmailInput,
    onPasswordInput,
    onAuthenticate,
    onClose,
}: LoginDialogProps) {
    return (
        <div
            className="modal-backdrop"
            style={{ display: isOpen ? 'grid' : 'none' }}
            role="presentation"
        >
            <section
                className="auth-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="login-title"
            >
                <button
                    className="modal-close"
                    type="button"
                    aria-label="Close sign in"
                    onClick={onClose}
                >
                    ×
                </button>
                <div className="dialog-mark">✦</div>
                <span className="eyebrow">Welcome to forma</span>
                <h2 id="login-title">Sign in to your space</h2>
                <p className="dialog-description">
                    Your plans, notes, and next big idea are waiting.
                </p>
                <label className="field-label" htmlFor="login-email">Email address</label>
                <input
                    className="field-input"
                    id="login-email"
                    type="email"
                    autoComplete="username"
                    value={email}
                    onInput={(event) => onEmailInput((event.currentTarget as HTMLInputElement).value)}
                />
                <label className="field-label" htmlFor="login-password">Password</label>
                <input
                    className="field-input"
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onInput={(event) => onPasswordInput((event.currentTarget as HTMLInputElement).value)}
                />
                <p
                    className="auth-error"
                    role="alert"
                    style={{ display: validationMessage ? 'block' : 'none' }}
                >
                    {validationMessage}
                </p>
                <button
                    className="button-primary dialog-submit"
                    type="button"
                    onClick={onAuthenticate}
                >
                    Sign in
                </button>
                <p className="demo-hint">Demo: demo@forma.app · formademo</p>
            </section>
        </div>
    )
}
