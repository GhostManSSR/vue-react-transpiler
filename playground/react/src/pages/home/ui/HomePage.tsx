interface HomePageProps {
    onLogout: () => void
}

export default function HomePage({ onLogout }: HomePageProps) {
    return (
        <main className="page-content">
            <section className="home-panel">
                <span className="eyebrow">Your workspace</span>
                <h1>Welcome home</h1>
                <p>You are signed in to your personal space. Here is a little room to get started.</p>
                <div className="feature-list">
                    <div className="feature-card"><span className="feature-icon">/|\</span>Pick one priority for today</div>
                    <div className="feature-card"><span className="feature-icon">/*\</span>Make a little time to focus</div>
                    <div className="feature-card"><span className="feature-icon">//*\\</span>Celebrate what you finish</div>
                </div>
                <button className="button-quiet" style={{ marginTop: 28 }} onClick={onLogout}>Sign out</button>
            </section>
        </main>
    )
}
