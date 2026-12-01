interface WelcomePageProps {
    onLogin: () => void
}

export default function WelcomePage({ onLogin }: WelcomePageProps) {
    return (
        <main className="page-content hero">
            <section>
                <span className="eyebrow">Less noise, more momentum</span>
                <h1>Your best work starts with a little more calm.</h1>
                <p className="hero-copy">
                    A thoughtfully simple space to organize your day, keep your
                    priorities close, and make room for what matters.
                </p>
                <button className="button-primary" onClick={onLogin}>Get started</button>
            </section>
            <aside className="hero-card">
                <span className="eyebrow">Today, at your pace</span>
                <h2>A clearer view of your day</h2>
                <p>Bring tasks, notes, and small wins together in one welcoming workspace.</p>
            </aside>
        </main>
    )
}
