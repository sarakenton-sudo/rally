-- ============================================================
-- Invite pages (rally-hub.com/join/CODE and /connect/CODE)
-- Say who the invite is from before the person signs up. Read-only, needs the
-- full code, and returns first names only (same as get_fan_invite, 00095).
-- Safe to run more than once.
-- ============================================================

-- Co-parent / athlete invite: only while it can still be accepted.
CREATE OR REPLACE FUNCTION get_family_invite(p_code TEXT)
RETURNS JSON LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT json_build_object(
        'invite_type', i.invite_type,
        'inviter_first_name', (SELECT NULLIF(split_part(trim(p.display_name), ' ', 1), '')
                                 FROM user_profiles p
                                WHERE p.id = i.inviter_id AND p.display_name NOT LIKE '%@%'), -- never an email
        -- "All athletes" makes one invite per athlete; accepting one accepts them all.
        'athlete_first_names', (SELECT string_agg(DISTINCT a.first_name, ' & ' ORDER BY a.first_name)
                                  FROM athlete_invites s JOIN athletes a ON a.id = s.athlete_id
                                 WHERE s.id = i.id
                                    OR (i.invite_type = 'admin' AND s.inviter_id = i.inviter_id
                                        AND s.email = i.email AND s.invite_type = i.invite_type
                                        AND s.status = 'pending' AND s.expires_at > now()))
    )
    FROM athlete_invites i
    WHERE lower(i.invite_code) = lower(regexp_replace(COALESCE(p_code, ''), '[^a-zA-Z0-9]', '', 'g'))
      AND i.status = 'pending' AND i.expires_at > now()
    LIMIT 1;
$$;
REVOKE ALL ON FUNCTION get_family_invite(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_family_invite(TEXT) TO anon, authenticated;

-- A coach's client code. The slug is returned only if the booking page is public.
CREATE OR REPLACE FUNCTION get_coach_client_invite(p_code TEXT)
RETURNS JSON LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT json_build_object(
        'display_name', c.display_name,
        'slug', CASE WHEN c.booking_page_published THEN c.slug END
    )
    FROM coaches c
    WHERE upper(c.invite_code) = upper(regexp_replace(COALESCE(p_code, ''), '[^a-zA-Z0-9]', '', 'g'))
      AND COALESCE(p_code, '') <> ''
    LIMIT 1;
$$;
REVOKE ALL ON FUNCTION get_coach_client_invite(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_coach_client_invite(TEXT) TO anon, authenticated;
