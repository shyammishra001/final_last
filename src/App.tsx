import { useState } from "react";
import Login, { type Session } from "./components/Login";
import Dashboard from "./components/Dashboard";

export default function App() {
  // Token + capital + risk live ONLY in this React state (session memory). Logout wipes them.
  const [session, setSession] = useState<Session | null>(null);
  if (!session) return <Login onUnlock={setSession} />;
  return <Dashboard session={session} onLogout={() => setSession(null)} />;
}
