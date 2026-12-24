-- ============================================================
-- Account deletion (App Store 5.1.1(v)) and Sign in with Apple (4.8)
-- Paste into the SQL Editor as one run. Safe to run again.
--
-- 1. Rows that should outlive the person who made them:
--    * travel and tickets (hotel_bookings, flight_bookings, tournament_tickets)
--      belong to the family's tournament, so created_by_user_id becomes NULL
--      instead of deleting the booking. INSERT policies still require
--      created_by_user_id = auth.uid(), so new rows always have it.
--    * lesson, payment and signed-document records the coach needs
--      (booking_requests, bookings, policy_acceptances) keep existing with
--      parent_user_id / athlete_id NULL when the parent or athlete is deleted.
--      Parents see these rows by parent_user_id or athlete, so a NULL row is
--      simply invisible to them; coaches see them by coach_id. A coach who
--      deletes their account still takes their coach data with them
--      (coach_id cascades).
--    * guests.user_id had no ON DELETE (blocked deletion): now cascades.
-- 2. Vault: deleting a credential_secrets row (e.g. its admin_config cascading)
--    now deletes the encrypted Vault secret too; old orphans are removed.
-- 3. apple_tokens: Sign in with Apple refresh tokens, server-only, so
--    delete-account can revoke them with Apple.
-- 4. prepare_account_deletion(uid): called by the delete-account function
--    (service role) before the auth user is deleted. Hands a shared family
--    to the remaining parent.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Foreign keys. Drops whatever FK sits on the column (names differ
--    because 00009 renamed user_id → created_by_user_id) and re-adds it.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.rally_set_fk(p_table regclass, p_col TEXT, p_ref TEXT, p_action TEXT, p_name TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE c RECORD;
BEGIN
    FOR c IN
        SELECT con.conname FROM pg_constraint con
         WHERE con.conrelid = p_table AND con.contype = 'f'
           AND con.conkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = p_table AND attname = p_col)]::smallint[]
    LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', p_table, c.conname);
    END LOOP;
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %s ON DELETE %s',
                   p_table, p_name, p_col, p_ref, p_action);
END;
$$;

-- Travel and tickets stay with the family.
ALTER TABLE hotel_bookings     ALTER COLUMN created_by_user_id DROP NOT NULL;
ALTER TABLE flight_bookings    ALTER COLUMN created_by_user_id DROP NOT NULL;
ALTER TABLE tournament_tickets ALTER COLUMN created_by_user_id DROP NOT NULL;
SELECT pg_temp.rally_set_fk('hotel_bookings',     'created_by_user_id', 'auth.users(id)', 'SET NULL', 'hotel_bookings_created_by_user_id_fkey');
SELECT pg_temp.rally_set_fk('flight_bookings',    'created_by_user_id', 'auth.users(id)', 'SET NULL', 'flight_bookings_created_by_user_id_fkey');
SELECT pg_temp.rally_set_fk('tournament_tickets', 'created_by_user_id', 'auth.users(id)', 'SET NULL', 'tournament_tickets_created_by_user_id_fkey');

-- Guests go with the parent who added them.
SELECT pg_temp.rally_set_fk('guests', 'user_id', 'auth.users(id)', 'CASCADE', 'guests_user_id_fkey');

-- Coach records outlive the parent (and the athlete).
ALTER TABLE booking_requests   ALTER COLUMN parent_user_id DROP NOT NULL;
ALTER TABLE bookings           ALTER COLUMN parent_user_id DROP NOT NULL;
ALTER TABLE policy_acceptances ALTER COLUMN parent_user_id DROP NOT NULL;
ALTER TABLE booking_requests   ALTER COLUMN athlete_id DROP NOT NULL;
ALTER TABLE bookings           ALTER COLUMN athlete_id DROP NOT NULL;
ALTER TABLE policy_acceptances ALTER COLUMN athlete_id DROP NOT NULL;
SELECT pg_temp.rally_set_fk('booking_requests',   'parent_user_id', 'auth.users(id)', 'SET NULL', 'booking_requests_parent_user_id_fkey');
SELECT pg_temp.rally_set_fk('bookings',           'parent_user_id', 'auth.users(id)', 'SET NULL', 'bookings_parent_user_id_fkey');
SELECT pg_temp.rally_set_fk('policy_acceptances', 'parent_user_id', 'auth.users(id)', 'SET NULL', 'policy_acceptances_parent_user_id_fkey');
SELECT pg_temp.rally_set_fk('booking_requests',   'athlete_id', 'athletes(id)', 'SET NULL', 'booking_requests_athlete_id_fkey');
SELECT pg_temp.rally_set_fk('bookings',           'athlete_id', 'athletes(id)', 'SET NULL', 'bookings_athlete_id_fkey');
SELECT pg_temp.rally_set_fk('policy_acceptances', 'athlete_id', 'athletes(id)', 'SET NULL', 'policy_acceptances_athlete_id_fkey');

-- ------------------------------------------------------------
-- 2. Vault secrets follow their credential_secrets row.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION credential_secret_drop_vault()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, vault AS $$
BEGIN
    DELETE FROM vault.secrets WHERE id = OLD.secret_id;
    RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION credential_secret_drop_vault() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS credential_secrets_drop_vault ON credential_secrets;
CREATE TRIGGER credential_secrets_drop_vault
    AFTER DELETE ON credential_secrets
    FOR EACH ROW EXECUTE FUNCTION credential_secret_drop_vault();

-- One-off: secrets whose credential row is already gone (deleted accounts).
DELETE FROM vault.secrets s
 WHERE s.name LIKE 'rally_cred_%'
   AND NOT EXISTS (SELECT 1 FROM credential_secrets cs WHERE cs.secret_id = s.id);

-- ------------------------------------------------------------
-- 3. Sign in with Apple refresh tokens (apple-token function writes,
--    delete-account reads + revokes). No client access.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS apple_tokens (
    user_id       UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    refresh_token TEXT NOT NULL,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE apple_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON apple_tokens FROM anon, authenticated;

-- ------------------------------------------------------------
-- 4. prepare_account_deletion: hand a shared family to the parent who stays.
--    For each athlete the leaving parent is primary for, another linked
--    parent (view or manage) becomes primary with manage permission. The
--    leaving parent's family settings (admin_config: saved logins, calendar
--    feed) move to the new primary if they have none, or their saved logins
--    are merged into the new primary's settings. Fans and plans@ forwards
--    move too. Personal settings (trusted emails, Gmail) are not handed over.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION prepare_account_deletion(p_user UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_new UUID;
    v_ath RECORD;
    v_succ UUID;
    v_cfg RECORD;
    v_new_cfg UUID;
    v_promoted INT := 0;
    v_config TEXT := NULL;
BEGIN
    IF p_user IS NULL THEN RETURN jsonb_build_object('new_owner', NULL); END IF;

    -- The family's next owner: a parent linked to the athletes this person is
    -- primary for. Prefer manage, then most shared athletes, then longest linked.
    SELECT o.admin_id INTO v_new
      FROM admin_athletes mine
      JOIN admin_athletes o ON o.athlete_id = mine.athlete_id AND o.admin_id <> p_user
     WHERE mine.admin_id = p_user AND mine.is_primary
     GROUP BY o.admin_id
     ORDER BY bool_or(o.permission = 'manage') DESC, count(*) DESC, min(o.created_at)
     LIMIT 1;

    IF v_new IS NULL THEN
        RETURN jsonb_build_object('new_owner', NULL, 'athletes_promoted', 0);
    END IF;

    -- Promote a successor on each athlete (the family owner where linked).
    FOR v_ath IN SELECT athlete_id FROM admin_athletes WHERE admin_id = p_user AND is_primary LOOP
        SELECT o.admin_id INTO v_succ
          FROM admin_athletes o
         WHERE o.athlete_id = v_ath.athlete_id AND o.admin_id <> p_user
         ORDER BY (o.admin_id = v_new) DESC, (o.permission = 'manage') DESC, o.created_at
         LIMIT 1;
        IF v_succ IS NOT NULL THEN
            UPDATE admin_athletes SET permission = 'manage', is_primary = true
             WHERE athlete_id = v_ath.athlete_id AND admin_id = v_succ;
            v_promoted := v_promoted + 1;
        END IF;
    END LOOP;

    -- Family settings.
    FOR v_cfg IN SELECT id, external_links FROM admin_config WHERE user_id = p_user ORDER BY created_at LOOP
        SELECT id INTO v_new_cfg FROM admin_config WHERE user_id = v_new ORDER BY created_at LIMIT 1;
        IF v_new_cfg IS NULL THEN
            -- Hand the whole row over (its id stays, so saved passwords and the
            -- calendar feed come along). Drop the leaving parent's own emails.
            UPDATE admin_config
               SET user_id = v_new,
                   trusted_sender_emails = '{}',
                   travel_sync_emails = '{}',
                   gmail_connected = false,
                   gmail_email = NULL
             WHERE id = v_cfg.id;
            v_config := 'transferred';
        ELSE
            -- Move saved passwords, then merge the filled-in logins into the
            -- new owner's list (the vault trigger keeps cred_ids it sees).
            UPDATE credential_secrets cs SET admin_config_id = v_new_cfg
             WHERE cs.admin_config_id = v_cfg.id
               AND NOT EXISTS (SELECT 1 FROM credential_secrets x WHERE x.admin_config_id = v_new_cfg AND x.cred_id = cs.cred_id);
            WITH old_filled AS (
                SELECT e FROM jsonb_array_elements(COALESCE(v_cfg.external_links, '[]'::jsonb)) e
                 WHERE jsonb_typeof(v_cfg.external_links) = 'array'
                   AND (COALESCE(e->>'url', '') <> '' OR COALESCE(e->>'username', '') <> ''
                        OR COALESCE((e->>'has_password')::boolean, false))
            ), cur AS (
                SELECT COALESCE(external_links, '[]'::jsonb) AS links FROM admin_config WHERE id = v_new_cfg
            ), kept AS (
                -- The new owner's logins, minus empty placeholders a filled one replaces.
                SELECT e FROM cur, jsonb_array_elements(CASE WHEN jsonb_typeof(cur.links) = 'array' THEN cur.links ELSE '[]'::jsonb END) e
                 WHERE NOT (COALESCE(e->>'url', '') = '' AND COALESCE(e->>'username', '') = ''
                            AND NOT COALESCE((e->>'has_password')::boolean, false)
                            AND lower(COALESCE(e->>'label', '')) IN (SELECT lower(COALESCE(o.e->>'label', '')) FROM old_filled o))
            )
            UPDATE admin_config
               SET external_links = (SELECT COALESCE(jsonb_agg(e), '[]'::jsonb) FROM kept)
                                 || (SELECT COALESCE(jsonb_agg(o.e), '[]'::jsonb) FROM old_filled o
                                      WHERE NOT EXISTS (SELECT 1 FROM kept k WHERE k.e->>'cred_id' = o.e->>'cred_id'))
             WHERE id = v_new_cfg;
            -- Keep the subscribed calendar link working if the new owner has none.
            UPDATE family_calendar_feeds SET admin_config_id = v_new_cfg
             WHERE admin_config_id = v_cfg.id
               AND NOT EXISTS (SELECT 1 FROM family_calendar_feeds WHERE admin_config_id = v_new_cfg);
            v_config := COALESCE(v_config, 'merged');
        END IF;
    END LOOP;

    -- Fans the leaving parent invited keep following the family.
    UPDATE fans SET owner_id = v_new WHERE owner_id = p_user;
    -- Emails forwarded to plans@ (filed under the primary) stay in the family
    -- inbox. Gmail-synced messages are the leaving parent's own and are deleted.
    UPDATE forwarded_emails SET user_id = v_new
     WHERE user_id = p_user AND COALESCE(source, 'forward') <> 'gmail';

    RETURN jsonb_build_object('new_owner', v_new, 'athletes_promoted', v_promoted, 'config', v_config);
END;
$$;
REVOKE ALL ON FUNCTION prepare_account_deletion(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION prepare_account_deletion(UUID) TO service_role;
