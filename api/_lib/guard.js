// Shared auth guard for AI endpoints: the caller must be a logged-in Supabase
// user AND faculty/admin (checked server-side via the security-definer
// is_faculty() RPC with the caller's own token — RLS-safe, no service key).
const SUPABASE_URL = process.env.VITE_SUPABASE_URL
const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY

export async function requireFaculty(req) {
  if (!SUPABASE_URL || !ANON_KEY) return { status: 500, error: 'Server missing Supabase configuration.' }
  const auth = req.headers.authorization || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  if (!token) return { status: 401, error: 'Log in with a faculty account to use the AI builder.' }
  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` }
  })
  if (!userRes.ok) return { status: 401, error: 'Your session has expired — log in again.' }
  const user = await userRes.json()
  if (!user?.id) return { status: 401, error: 'Your session has expired — log in again.' }
  const rpc = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_faculty`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}'
  })
  const isFaculty = rpc.ok ? await rpc.json() : false
  if (isFaculty !== true) return { status: 403, error: 'The AI case builder is available to faculty and administrators.' }
  return { user }
}
