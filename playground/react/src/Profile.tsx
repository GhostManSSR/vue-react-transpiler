import { useState } from 'react'

interface ProfileProps {
    name: string
}

export default function Profile({ name }: ProfileProps) {
    const [visits, setVisits] = useState(0)

    return (
        <section>
            <p>Hello {name}</p>
            <button onClick={() => setVisits(visits + 1)}>
                Visits: {visits}
            </button>
        </section>
    )
}
