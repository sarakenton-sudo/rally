-- ============================================================
-- "My Email Addresses": say so when an address can't work.
-- plans@ files an email under the account that signs in with the sender's
-- address, before looking at anyone's added addresses. Adding an address that
-- is another family's login therefore did nothing, silently; and if two
-- families added the same address, one was picked arbitrarily.
-- Logins still win (otherwise anyone could add your login address and receive
-- your bookings); adding such an address is now refused with the reason.
-- Only newly added addresses are checked. Safe to run more than once.
-- ============================================================
CREATE OR REPLACE FUNCTION check_trusted_sender_emails()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_addr TEXT;
    v_family UUID[];
BEGIN
    -- This account and everyone who shares an athlete with it.
    SELECT array_agg(DISTINCT x.id) INTO v_family FROM (
        SELECT NEW.user_id AS id
        UNION
        SELECT o.admin_id FROM admin_athletes m
          JOIN admin_athletes o ON o.athlete_id = m.athlete_id
         WHERE m.admin_id = NEW.user_id
    ) x;

    FOR v_addr IN
        SELECT DISTINCT lower(trim(e)) FROM unnest(NEW.trusted_sender_emails) e
        EXCEPT
        SELECT lower(trim(e)) FROM unnest(OLD.trusted_sender_emails) e
    LOOP
        -- Another family's login (a fan or coach login has no family inbox, so it's fine).
        IF EXISTS (
            SELECT 1 FROM auth.users u
             WHERE lower(u.email) = v_addr AND u.id <> ALL (v_family)
               AND (EXISTS (SELECT 1 FROM admin_config c WHERE c.user_id = u.id)
                 OR EXISTS (SELECT 1 FROM admin_athletes a WHERE a.admin_id = u.id))
        ) THEN
            RAISE EXCEPTION '% is the login for another RallyHUB account, so emails sent from it go to that account. Forward from a different address, or sign in to that account to see them.', v_addr;
        END IF;
        IF EXISTS (
            SELECT 1 FROM admin_config c
             WHERE c.user_id <> ALL (v_family)
               AND EXISTS (SELECT 1 FROM unnest(c.trusted_sender_emails) e WHERE lower(trim(e)) = v_addr)
        ) THEN
            RAISE EXCEPTION '% is already added to another RallyHUB account. Remove it there first, or use a different address.', v_addr;
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION check_trusted_sender_emails() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS admin_config_sender_emails_check ON admin_config;
CREATE TRIGGER admin_config_sender_emails_check
    BEFORE UPDATE OF trusted_sender_emails ON admin_config
    FOR EACH ROW
    WHEN (NEW.trusted_sender_emails IS DISTINCT FROM OLD.trusted_sender_emails)
    EXECUTE FUNCTION check_trusted_sender_emails();
