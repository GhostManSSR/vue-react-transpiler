import React, { useCallback, useEffect, useState } from "react";

export interface User {
    id: number;
    name: string;
}

export interface UserProfileProps {
    userId: number;
    onLoaded?: (user: User) => void;
}

export const UserProfile: React.FC<UserProfileProps> = ({
                                                            userId,
                                                            onLoaded,
                                                        }) => {
    const [user, setUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const loadUser = useCallback(
        async (signal: AbortSignal) => {
            setLoading(true);
            setError(null);

            try {
                const response = await fetch(`/api/users/${userId}`, { signal });

                if (!response.ok) {
                    throw new Error("Unable to load user");
                }

                const nextUser = (await response.json()) as User;

                setUser(nextUser);
                onLoaded?.(nextUser);
            } catch (cause) {
                if (!signal.aborted) {
                    setError(
                        cause instanceof Error ? cause.message : String(cause),
                    );
                }
            } finally {
                if (!signal.aborted) {
                    setLoading(false);
                }
            }
        },
        [userId, onLoaded],
    );

    useEffect(() => {
        const controller = new AbortController();

        void loadUser(controller.signal);

        return () => {
            controller.abort();
        };
    }, [loadUser]);

    const handleClear = () => {
        setUser(null);
        setError(null);
    };

    return (
        <section>
            <p>
                {loading
                    ? "Loading..."
                    : user?.name ?? "User not found"}
            </p>

            {error && <p role="alert">{error}</p>}

            <button type="button" disabled={loading} onClick={handleClear}>
                Clear
            </button>
        </section>
    );
};

export default UserProfile;