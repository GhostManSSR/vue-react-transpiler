import React from "react";
export interface User {
  id: number;
  name: string;
}
export interface UserProfileProps {
  userId: number;
  onLoaded?: (user: User) => void;
}
export default function UserProfile({
  userId,
  onLoaded
}: UserProfileProps) {
  const [user, setUser] = React.useState<User | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const loadUser = async (signal: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/users/${userId}`, {
        signal
      });
      if (!response.ok) {
        throw new Error("Unable to load user");
      }
      const nextUser = (await response.json()) as User;
      setUser(nextUser);
      onLoaded?.(nextUser);
    } catch (cause) {
      if (!signal.aborted) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (!signal.aborted) {
        setLoading(false);
      }
    }
  };
  React.useEffect(() => {
    const controller = new AbortController();
    void loadUser(controller.signal);
    return () => {
      controller.abort();
    };
  }, [userId, onLoaded]);
  const handleClear = () => {
    setUser(null);
    setError(null);
  };
  return (
    <section>
      <p>
        {
          loading ? (
            "Loading..."
          ) : (
            user?.name ?? "User not found"
          )
        }
      </p>
      {
        error ? (
          <p role="alert">{error}</p>
        ) : (
          null
        )
      }
      <button type="button" disabled={loading} onClick={handleClear}>Clear</button>
    </section>
  );
}
