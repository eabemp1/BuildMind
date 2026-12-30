-- Additive, default-denied mapping from dedicated resource-issuer subject to
-- an existing BuildMind account. A later verified OAuth consent flow must
-- create/revoke these rows; MCP tools cannot write them.
CREATE TABLE IF NOT EXISTS public.chatgpt_mcp_grants (
  issuer text NOT NULL CHECK (char_length(issuer) BETWEEN 1 AND 512),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 256),
  client_id text NOT NULL CHECK (char_length(client_id) BETWEEN 1 AND 256),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  PRIMARY KEY (issuer, subject, client_id),
  CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);
ALTER TABLE public.chatgpt_mcp_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chatgpt_mcp_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.chatgpt_mcp_grants TO service_role;
CREATE INDEX IF NOT EXISTS chatgpt_mcp_grants_user_idx ON public.chatgpt_mcp_grants(user_id);
