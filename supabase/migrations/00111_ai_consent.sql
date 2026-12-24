-- ============================================================
-- AI consent (App Store 5.1.2(i)). Before pasted text, forwarded email or
-- Gmail content is sent to Anthropic (Claude) for extraction, the person
-- must opt in. Same shape as marketing consent (00081):
--   user_profiles.ai_consent      NULL = never asked, true = allowed, false = declined
--   user_profiles.ai_consent_at   when the current choice was made
--   ai_consent_events             append-only log with the exact wording shown
--   set_ai_consent(...)           the only write path for the person
-- ai_consent_nudged_at: last "turn AI on" push/email sent by process-email
-- when a forward arrived without consent (at most one per user per day).
--
-- Enforcement switch: platform_settings.ai_consent_enforced (default false).
-- Off = edge functions behave exactly as before (old app builds keep working).
-- Turn on once the build that asks for consent is live:
--   UPDATE platform_settings SET ai_consent_enforced = true, updated_at = now() WHERE id;
-- Re-runnable.
-- ============================================================

ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS ai_consent BOOLEAN;          -- NULL = never asked
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS ai_consent_at TIMESTAMPTZ;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS ai_consent_nudged_at TIMESTAMPTZ;

ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS ai_consent_enforced BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS ai_consent_events (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    consented    BOOLEAN NOT NULL,
    source       TEXT NOT NULL,          -- first_use | existing_user_prompt | settings
    consent_text TEXT,                   -- exactly what the person saw
    platform     TEXT,                   -- web | ios | android
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_consent_events_user ON ai_consent_events(user_id, created_at DESC);

ALTER TABLE ai_consent_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own AI consent history" ON ai_consent_events;
CREATE POLICY "Users read own AI consent history" ON ai_consent_events FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Admins read AI consent history" ON ai_consent_events;
CREATE POLICY "Admins read AI consent history" ON ai_consent_events FOR SELECT USING (is_admin());
-- Writes only through set_ai_consent.

CREATE OR REPLACE FUNCTION set_ai_consent(
    p_consent BOOLEAN, p_source TEXT, p_consent_text TEXT DEFAULT NULL, p_platform TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'auth required'; END IF;
    IF p_consent IS NULL THEN RAISE EXCEPTION 'consent must be true or false'; END IF;

    UPDATE user_profiles SET ai_consent = p_consent, ai_consent_at = now() WHERE id = auth.uid();
    IF NOT FOUND THEN RAISE EXCEPTION 'profile not found'; END IF;

    INSERT INTO ai_consent_events (user_id, consented, source, consent_text, platform)
    VALUES (auth.uid(), p_consent, COALESCE(NULLIF(p_source, ''), 'settings'), p_consent_text, p_platform);
    RETURN p_consent;
END;
$$;
REVOKE ALL ON FUNCTION set_ai_consent(BOOLEAN, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_ai_consent(BOOLEAN, TEXT, TEXT, TEXT) TO authenticated;
