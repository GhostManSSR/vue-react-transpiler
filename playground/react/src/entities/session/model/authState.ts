export type AuthState = 'anonymous' | 'authenticated'

export interface AuthCredentials {
    email: string
    password: string
}

export type AuthCommand =
    | { type: 'authenticate'; credentials: AuthCredentials }
    | { type: 'logout' }

export function transitionAuthState(
    state: AuthState,
    command: AuthCommand,
): AuthState {
    switch (command.type) {
        case 'authenticate':
            return command.credentials.email === 'demo@forma.app' &&
                command.credentials.password === 'formademo'
                ? 'authenticated'
                : state
        case 'logout':
            return 'anonymous'
    }
}
