import { describe, expect, it } from 'vitest'
import { transitionAuthState as transitionReactAuthState } from '../playground/react/src/entities/session/model/authState.js'
import {
    authState as vueAuthState,
    transitionAuthState as transitionVueAuthState,
} from '../playground/vue/src/entities/session/model/authState.js'

const validCredentials = {
    email: 'demo@forma.app',
    password: 'formademo',
}

const invalidCredentials = {
    email: 'wrong@example.com',
    password: 'incorrect',
}

describe('playground auth commands', () => {
    it('validates React login and handles logout commands', () => {
        expect(transitionReactAuthState('anonymous', {
            type: 'authenticate',
            credentials: validCredentials,
        })).toBe('authenticated')

        expect(transitionReactAuthState('anonymous', {
            type: 'authenticate',
            credentials: invalidCredentials,
        })).toBe('anonymous')

        expect(transitionReactAuthState('authenticated', {
            type: 'logout',
        })).toBe('anonymous')
    })

    it('validates Vue login and handles logout commands', () => {
        vueAuthState.value = transitionVueAuthState('anonymous', {
            type: 'authenticate',
            credentials: validCredentials,
        })
        expect(vueAuthState.value).toBe('authenticated')

        expect(transitionVueAuthState('anonymous', {
            type: 'authenticate',
            credentials: invalidCredentials,
        })).toBe('anonymous')

        vueAuthState.value = transitionVueAuthState(vueAuthState.value, {
            type: 'logout',
        })
        expect(vueAuthState.value).toBe('anonymous')
    })
})
