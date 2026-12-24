-- ============================================================
-- 00109 — Roles & minors hardening (App Store 1.0)
--
-- 1. user_profiles.role / account_type can't be changed by the app directly.
--    Only SECURITY DEFINER RPCs (accept_athlete_invite, accept_fan_invite,
--    claim_coach_account, setup_onboarding, handle_new_user) and the service
--    role may change them. The guard checks current_user, which inside a
--    SECURITY DEFINER function is the function owner — so it is deliberately
--    NOT security definer itself.
-- 2. handle_new_user: sign-up metadata may only pick 'parent' or 'coach'.
-- 3. athlete_invites: only someone who manages the athlete can create or edit
--    an invite (a view-only co-parent could otherwise invite a 'manage' parent).
-- 4. Athlete logins 13+: the 00108 check also runs on UPDATE, and again when
--    the invite is accepted.
-- 5. leads.admin_notified_at: notify-new-lead texts once per lead.
-- 6. Housekeeping: dead gmail-sync cron; "Admins manage admin_athletes"
--    (already dropped by hand in prod — it let anyone add themselves as
--    manager of any athlete).
--
-- Safe to re-run. No ALTER TYPE ... ADD VALUE.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Guard role / account_type
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION user_profiles_guard_role()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    -- App clients only (PostgREST runs as these roles). Definer RPCs run as
    -- their owner, edge functions as service_role: both pass.
    IF current_user NOT IN ('authenticated', 'anon') THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' THEN
        IF NEW.role IS DISTINCT FROM 'admin'
           OR NEW.account_type IS NULL
           OR NEW.account_type NOT IN ('parent', 'coach') THEN
            RAISE EXCEPTION 'Not allowed to set the account role' USING ERRCODE = '42501';
        END IF;
    ELSIF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.account_type IS DISTINCT FROM OLD.account_type THEN
        RAISE EXCEPTION 'Not allowed to change the account role' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_profiles_guard_role ON user_profiles;
CREATE TRIGGER user_profiles_guard_role
    BEFORE INSERT OR UPDATE ON user_profiles
    FOR EACH ROW EXECUTE FUNCTION user_profiles_guard_role();

-- ------------------------------------------------------------
-- 2. handle_new_user (latest: 00062) — only 'parent' or 'coach' from metadata
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_type TEXT;
BEGIN
    v_type := COALESCE(NEW.raw_user_meta_data->>'account_type', 'parent');
    IF v_type NOT IN ('parent', 'coach') THEN
        v_type := 'parent';
    END IF;
    INSERT INTO user_profiles (id, role, display_name, account_type)
    VALUES (NEW.id, 'admin', NULL, v_type)
    ON CONFLICT (id) DO UPDATE SET account_type = EXCLUDED.account_type;
    RETURN NEW;
END;
$$;

-- ------------------------------------------------------------
-- 3. athlete_invites — writers must manage the athlete
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "Inviters manage invites" ON athlete_invites;
DROP POLICY IF EXISTS "Inviters read invites" ON athlete_invites;
DROP POLICY IF EXISTS "Managers create invites" ON athlete_invites;
DROP POLICY IF EXISTS "Managers update invites" ON athlete_invites;
DROP POLICY IF EXISTS "Inviters delete invites" ON athlete_invites;

CREATE POLICY "Inviters read invites"
    ON athlete_invites FOR SELECT
    USING (inviter_id = auth.uid());

CREATE POLICY "Managers create invites"
    ON athlete_invites FOR INSERT
    WITH CHECK (
        inviter_id = auth.uid()
        AND EXISTS (
            SELECT 1 FROM admin_athletes aa
            WHERE aa.admin_id = auth.uid()
              AND aa.athlete_id = athlete_invites.athlete_id
              AND aa.permission = 'manage'
        )
    );

-- Revoking your own invite stays allowed even if you no longer manage the athlete.
CREATE POLICY "Managers update invites"
    ON athlete_invites FOR UPDATE
    USING (inviter_id = auth.uid())
    WITH CHECK (
        inviter_id = auth.uid()
        AND (
            status = 'revoked'
            OR EXISTS (
                SELECT 1 FROM admin_athletes aa
                WHERE aa.admin_id = auth.uid()
                  AND aa.athlete_id = athlete_invites.athlete_id
                  AND aa.permission = 'manage'
            )
        )
    );

CREATE POLICY "Inviters delete invites"
    ON athlete_invites FOR DELETE
    USING (inviter_id = auth.uid());

-- ------------------------------------------------------------
-- 4a. 13+ check (00108) — also on UPDATE; skip rows that aren't pending
--     (revoking/accepting an old invite must still work)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION athlete_invite_age_check()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_name TEXT;
    v_grad INT;
    v_school_year_end INT := extract(year FROM now())::int
        + CASE WHEN extract(month FROM now()) >= 8 THEN 1 ELSE 0 END;
BEGIN
    IF NEW.invite_type IS DISTINCT FROM 'athlete' THEN RETURN NEW; END IF;
    IF NEW.status IS DISTINCT FROM 'pending' THEN RETURN NEW; END IF;
    SELECT first_name, grad_year INTO v_name, v_grad FROM athletes WHERE id = NEW.athlete_id;
    IF v_grad IS NULL THEN
        RAISE EXCEPTION 'Add %''s grad year first. Athlete logins are only for athletes 13 or older.', coalesce(v_name, 'the athlete');
    END IF;
    IF 12 - (v_grad - v_school_year_end) < 8 THEN
        RAISE EXCEPTION 'Athlete logins are only for athletes 13 or older (8th grade and up). % can use the app through your account.', coalesce(v_name, 'Your athlete');
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS athlete_invites_age_check ON athlete_invites;
CREATE TRIGGER athlete_invites_age_check
    BEFORE INSERT OR UPDATE OF invite_type, athlete_id, expires_at, status ON athlete_invites
    FOR EACH ROW EXECUTE FUNCTION athlete_invite_age_check();

-- ------------------------------------------------------------
-- 4b. accept_athlete_invite (latest: 00076) + 13+ check in the athlete branch
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION accept_athlete_invite(code TEXT)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_invite athlete_invites%ROWTYPE;
    v_sibling athlete_invites%ROWTYPE;
    v_grad INT;
    v_school_year_end INT := extract(year FROM now())::int
        + CASE WHEN extract(month FROM now()) >= 8 THEN 1 ELSE 0 END;
BEGIN
    -- Find the invite
    SELECT * INTO v_invite
    FROM athlete_invites
    -- Forgiving match: iPhone keyboards capitalize the first letter, autocorrect,
    -- or add spaces/dashes. Codes are lowercase hex, so compare normalized.
    WHERE lower(invite_code) = lower(regexp_replace(COALESCE(code, ''), '[^a-zA-Z0-9]', '', 'g'))
      AND status = 'pending'
      AND expires_at > now()
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN json_build_object('success', false, 'error', 'Invalid or expired invite code');
    END IF;

    -- Prevent self-invite
    IF v_invite.inviter_id = auth.uid() THEN
        RETURN json_build_object('success', false, 'error', 'Cannot accept your own invite');
    END IF;

    IF v_invite.invite_type = 'admin' THEN
        -- Create user_profiles if not exists
        INSERT INTO user_profiles (id, role) VALUES (auth.uid(), 'admin')
        ON CONFLICT (id) DO UPDATE SET role = 'admin';

        -- Link this athlete
        INSERT INTO admin_athletes (admin_id, athlete_id, permission, is_primary)
        VALUES (auth.uid(), v_invite.athlete_id, v_invite.permission, false)
        ON CONFLICT (admin_id, athlete_id) DO NOTHING;

        -- Mark this invite accepted
        UPDATE athlete_invites SET status = 'accepted' WHERE id = v_invite.id;

        -- Auto-accept all other pending invites from the same inviter to the same email
        FOR v_sibling IN
            SELECT * FROM athlete_invites
            WHERE inviter_id = v_invite.inviter_id
              AND email = v_invite.email
              AND invite_type = v_invite.invite_type
              AND status = 'pending'
              AND expires_at > now()
              AND id != v_invite.id
        LOOP
            INSERT INTO admin_athletes (admin_id, athlete_id, permission, is_primary)
            VALUES (auth.uid(), v_sibling.athlete_id, v_sibling.permission, false)
            ON CONFLICT (admin_id, athlete_id) DO NOTHING;

            UPDATE athlete_invites SET status = 'accepted' WHERE id = v_sibling.id;
        END LOOP;

    ELSIF v_invite.invite_type = 'athlete' THEN
        -- Athlete logins are 13+ only (same rule as athlete_invite_age_check):
        -- re-checked here because grad year can change after the invite is sent.
        SELECT grad_year INTO v_grad FROM athletes WHERE id = v_invite.athlete_id;
        IF v_grad IS NULL OR 12 - (v_grad - v_school_year_end) < 8 THEN
            RETURN json_build_object('success', false, 'error', 'Athlete logins are only for athletes 13 or older. Ask your parent to check your grad year in RallyHUB.');
        END IF;

        -- Set user_profiles to athlete role
        INSERT INTO user_profiles (id, role) VALUES (auth.uid(), 'athlete')
        ON CONFLICT (id) DO UPDATE SET role = 'athlete';

        -- Link auth account to athletes.user_id
        UPDATE athletes SET user_id = auth.uid()
        WHERE id = v_invite.athlete_id AND user_id IS NULL;

        IF NOT FOUND THEN
            RETURN json_build_object('success', false, 'error', 'Athlete already linked to another account');
        END IF;

        -- Mark invite accepted
        UPDATE athlete_invites SET status = 'accepted' WHERE id = v_invite.id;
    END IF;

    RETURN json_build_object('success', true, 'message', 'Invite accepted successfully');
END;
$$;

-- ------------------------------------------------------------
-- 5. notify-new-lead: one text per lead
-- ------------------------------------------------------------
ALTER TABLE leads ADD COLUMN IF NOT EXISTS admin_notified_at TIMESTAMPTZ;

-- ------------------------------------------------------------
-- 6. Housekeeping
-- ------------------------------------------------------------
-- gmail-sync was deleted from prod; stop the cron calling it (no-op if absent).
DO $$ BEGIN PERFORM cron.unschedule('gmail-sync-cron'); EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- This policy let anyone INSERT themselves into admin_athletes for any athlete.
-- Already dropped by hand in prod; recorded here. Links are created only by
-- SECURITY DEFINER RPCs (setup_onboarding, create athlete, invite accept, ...).
DROP POLICY IF EXISTS "Admins manage admin_athletes" ON admin_athletes;
