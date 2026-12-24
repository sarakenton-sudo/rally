-- ============================================================
-- 00110 — View-only really is view-only
--
-- Write policies on family data used my_athlete_ids() / my_season_ids(),
-- which also cover view-only co-parents and the athlete's own login, so both
-- could add/edit/delete tournaments, bookings, games, guests, tickets and
-- USAV profiles. Writes now need admin_athletes.permission = 'manage'.
--
-- SELECT policies are unchanged (still my_athlete_ids()/my_season_ids()).
-- Creator checks (created_by_user_id = auth.uid()) are kept where they were.
-- SECURITY DEFINER RPCs and the service role bypass RLS, so onboarding,
-- imports via edge functions, invite/fan RPCs etc. are unaffected.
-- Saved-password reveal (get_credential_password / can_read_family_config)
-- is intentionally NOT changed: view-only co-parents keep it.
--
-- Latest policies replaced (all from 00009 unless noted):
--   tournaments        Users insert tournaments / Users update accessible
--                      tournaments / Admins delete tournaments
--   hotel_bookings     Users insert|update|delete hotel bookings
--   flight_bookings    Users insert|update|delete flight bookings
--   team_events        Users insert team events / Users update team events /
--                      Admins delete team events ("Family deletes team
--                      events", 00094, is already manage-only and stays)
--   tournament_guests  Users insert|update tournament guests / Admins delete
--                      tournament guests
--   tournament_tickets Users insert tickets / Users update accessible tickets /
--                      Users delete own tickets (00050)
--   usav_profiles      Users insert|update USAV profiles / Admins delete USAV
--                      profiles
--   guests             Users insert own guests (00017) / Users update|delete
--                      accessible guests (00049)
--
-- Safe to re-run.
-- ============================================================

-- ------------------------------------------------------------
-- Helpers
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION my_writable_athlete_ids()
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT athlete_id FROM admin_athletes
    WHERE admin_id = auth.uid() AND permission = 'manage'
$$;

CREATE OR REPLACE FUNCTION my_writable_season_ids()
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT s.id FROM seasons s
    WHERE s.athlete_id IN (SELECT my_writable_athlete_ids())
$$;

-- ------------------------------------------------------------
-- tournaments
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "Users insert tournaments" ON tournaments;
DROP POLICY IF EXISTS "Users update accessible tournaments" ON tournaments;
DROP POLICY IF EXISTS "Admins delete tournaments" ON tournaments;

CREATE POLICY "Users insert tournaments"
    ON tournaments FOR INSERT
    WITH CHECK (season_id IN (SELECT my_writable_season_ids()));

CREATE POLICY "Users update accessible tournaments"
    ON tournaments FOR UPDATE
    USING (season_id IN (SELECT my_writable_season_ids()))
    WITH CHECK (season_id IN (SELECT my_writable_season_ids()));

CREATE POLICY "Admins delete tournaments"
    ON tournaments FOR DELETE
    USING (season_id IN (SELECT my_writable_season_ids()));

-- ------------------------------------------------------------
-- hotel_bookings (insert/delete stay creator-only, now also need manage;
-- before, insert didn't check the tournament at all)
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "Users insert hotel bookings" ON hotel_bookings;
DROP POLICY IF EXISTS "Users update hotel bookings" ON hotel_bookings;
DROP POLICY IF EXISTS "Users delete hotel bookings" ON hotel_bookings;

CREATE POLICY "Users insert hotel bookings"
    ON hotel_bookings FOR INSERT
    WITH CHECK (
        auth.uid() = created_by_user_id
        AND tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids()))
    );

CREATE POLICY "Users update hotel bookings"
    ON hotel_bookings FOR UPDATE
    USING (tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids())))
    WITH CHECK (tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids())));

CREATE POLICY "Users delete hotel bookings"
    ON hotel_bookings FOR DELETE
    USING (
        auth.uid() = created_by_user_id
        AND tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids()))
    );

-- ------------------------------------------------------------
-- flight_bookings (same shape as hotels)
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "Users insert flight bookings" ON flight_bookings;
DROP POLICY IF EXISTS "Users update flight bookings" ON flight_bookings;
DROP POLICY IF EXISTS "Users delete flight bookings" ON flight_bookings;

CREATE POLICY "Users insert flight bookings"
    ON flight_bookings FOR INSERT
    WITH CHECK (
        auth.uid() = created_by_user_id
        AND tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids()))
    );

CREATE POLICY "Users update flight bookings"
    ON flight_bookings FOR UPDATE
    USING (tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids())))
    WITH CHECK (tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids())));

CREATE POLICY "Users delete flight bookings"
    ON flight_bookings FOR DELETE
    USING (
        auth.uid() = created_by_user_id
        AND tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids()))
    );

-- ------------------------------------------------------------
-- team_events
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "Users insert team events" ON team_events;
DROP POLICY IF EXISTS "Users update team events" ON team_events;
DROP POLICY IF EXISTS "Admins delete team events" ON team_events;

CREATE POLICY "Users insert team events"
    ON team_events FOR INSERT
    WITH CHECK (season_id IN (SELECT my_writable_season_ids()));

CREATE POLICY "Users update team events"
    ON team_events FOR UPDATE
    USING (season_id IN (SELECT my_writable_season_ids()))
    WITH CHECK (season_id IN (SELECT my_writable_season_ids()));
-- DELETE: "Family deletes team events" (00094) already requires manage.

-- ------------------------------------------------------------
-- tournament_guests
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "Users insert tournament guests" ON tournament_guests;
DROP POLICY IF EXISTS "Users update tournament guests" ON tournament_guests;
DROP POLICY IF EXISTS "Admins delete tournament guests" ON tournament_guests;

CREATE POLICY "Users insert tournament guests"
    ON tournament_guests FOR INSERT
    WITH CHECK (EXISTS (
        SELECT 1 FROM tournaments t
        WHERE t.id = tournament_guests.tournament_id
          AND t.season_id IN (SELECT my_writable_season_ids())
    ));

CREATE POLICY "Users update tournament guests"
    ON tournament_guests FOR UPDATE
    USING (EXISTS (
        SELECT 1 FROM tournaments t
        WHERE t.id = tournament_guests.tournament_id
          AND t.season_id IN (SELECT my_writable_season_ids())
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM tournaments t
        WHERE t.id = tournament_guests.tournament_id
          AND t.season_id IN (SELECT my_writable_season_ids())
    ));

CREATE POLICY "Admins delete tournament guests"
    ON tournament_guests FOR DELETE
    USING (EXISTS (
        SELECT 1 FROM tournaments t
        WHERE t.id = tournament_guests.tournament_id
          AND t.season_id IN (SELECT my_writable_season_ids())
    ));

-- ------------------------------------------------------------
-- tournament_tickets (00050)
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "Users insert tickets" ON tournament_tickets;
DROP POLICY IF EXISTS "Users update accessible tickets" ON tournament_tickets;
DROP POLICY IF EXISTS "Users delete own tickets" ON tournament_tickets;

CREATE POLICY "Users insert tickets"
    ON tournament_tickets FOR INSERT
    WITH CHECK (
        auth.uid() = created_by_user_id
        AND tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids()))
    );

CREATE POLICY "Users update accessible tickets"
    ON tournament_tickets FOR UPDATE
    USING (tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids())))
    WITH CHECK (tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids())));

CREATE POLICY "Users delete own tickets"
    ON tournament_tickets FOR DELETE
    USING (
        auth.uid() = created_by_user_id
        AND tournament_id IN (SELECT t.id FROM tournaments t WHERE t.season_id IN (SELECT my_writable_season_ids()))
    );

-- ------------------------------------------------------------
-- usav_profiles
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "Users insert USAV profiles" ON usav_profiles;
DROP POLICY IF EXISTS "Users update USAV profiles" ON usav_profiles;
DROP POLICY IF EXISTS "Admins delete USAV profiles" ON usav_profiles;

CREATE POLICY "Users insert USAV profiles"
    ON usav_profiles FOR INSERT
    WITH CHECK (athlete_id IN (SELECT my_writable_athlete_ids()));

CREATE POLICY "Users update USAV profiles"
    ON usav_profiles FOR UPDATE
    USING (athlete_id IN (SELECT my_writable_athlete_ids()))
    WITH CHECK (athlete_id IN (SELECT my_writable_athlete_ids()));

CREATE POLICY "Admins delete USAV profiles"
    ON usav_profiles FOR DELETE
    USING (athlete_id IN (SELECT my_writable_athlete_ids()));

-- ------------------------------------------------------------
-- guests (owned by user_id; family-visible through athlete_id)
-- A guest tied to an athlete needs manage on that athlete; a personal guest
-- (athlete_id NULL) stays editable by its owner.
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "Users insert own guests" ON guests;
DROP POLICY IF EXISTS "Users update accessible guests" ON guests;
DROP POLICY IF EXISTS "Users delete accessible guests" ON guests;

CREATE POLICY "Users insert own guests"
    ON guests FOR INSERT
    WITH CHECK (
        auth.uid() = user_id
        AND (athlete_id IS NULL OR athlete_id IN (SELECT my_writable_athlete_ids()))
    );

CREATE POLICY "Users update accessible guests"
    ON guests FOR UPDATE
    USING (
        athlete_id IN (SELECT my_writable_athlete_ids())
        OR (user_id = auth.uid() AND athlete_id IS NULL)
    )
    WITH CHECK (
        athlete_id IN (SELECT my_writable_athlete_ids())
        OR (user_id = auth.uid() AND athlete_id IS NULL)
    );

CREATE POLICY "Users delete accessible guests"
    ON guests FOR DELETE
    USING (
        athlete_id IN (SELECT my_writable_athlete_ids())
        OR (user_id = auth.uid() AND athlete_id IS NULL)
    );
