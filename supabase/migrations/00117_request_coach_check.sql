-- ============================================================================
-- 00117: only the lesson's own coach can approve, decline or read a request.
--
-- The checks compared coach_id <> my_coach_id(). For anyone who isn't a coach
-- my_coach_id() is NULL, so the comparison was NULL and the check was skipped:
-- a parent could approve their own request, and anyone holding a request id
-- could read the athlete's health details. IS DISTINCT FROM treats NULL as
-- "not the coach". Also removes signed-out access. Safe to run more than once.
-- ============================================================================

CREATE OR REPLACE FUNCTION accept_booking_request(p_request_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_req        booking_requests%ROWTYPE;
    v_price      INT;
    v_booking_id UUID;
BEGIN
    SELECT * INTO v_req FROM booking_requests WHERE id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'request not found';
    END IF;
    IF v_req.coach_id IS DISTINCT FROM my_coach_id() THEN
        RAISE EXCEPTION 'not your request';
    END IF;
    IF v_req.status <> 'requested' THEN
        RAISE EXCEPTION 'request is % (expected requested)', v_req.status;
    END IF;

    SELECT price_cents INTO v_price FROM session_types WHERE id = v_req.session_type_id;

    UPDATE booking_requests SET status = 'accepted' WHERE id = p_request_id;
    -- Only fully book the slot when its seats are all taken; partially-filled
    -- clinic/camp slots stay 'open' so the remaining spots can still be booked.
    UPDATE slots
       SET status = CASE WHEN seats_taken >= seats_total THEN 'booked' ELSE 'open' END
     WHERE id = v_req.slot_id;

    INSERT INTO bookings (
        request_id, coach_id, parent_user_id, athlete_id, slot_id,
        price_cents, payment_status, status
    )
    VALUES (
        v_req.id, v_req.coach_id, v_req.parent_user_id, v_req.athlete_id, v_req.slot_id,
        v_price, 'authorized', 'confirmed'
    )
    RETURNING id INTO v_booking_id;

    RETURN jsonb_build_object(
        'booking_id', v_booking_id,
        'payment_intent_id', v_req.payment_intent_id,
        'success', true
    );
END;
$$;

CREATE OR REPLACE FUNCTION decline_booking_request(
    p_request_id UUID,
    p_reason     TEXT DEFAULT 'declined'   -- 'declined' | 'expired'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_req booking_requests%ROWTYPE;
BEGIN
    SELECT * INTO v_req FROM booking_requests WHERE id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'request not found';
    END IF;
    IF v_req.coach_id IS DISTINCT FROM my_coach_id() THEN
        RAISE EXCEPTION 'not your request';
    END IF;
    IF v_req.status <> 'requested' THEN
        RAISE EXCEPTION 'request is % (expected requested)', v_req.status;
    END IF;

    UPDATE booking_requests
       SET status = CASE WHEN p_reason = 'expired' THEN 'expired' ELSE 'declined' END
     WHERE id = p_request_id;

    -- Release the held seat.
    UPDATE slots
       SET seats_taken = GREATEST(seats_taken - 1, 0),
           status = CASE WHEN status = 'held' THEN 'open' ELSE status END
     WHERE id = v_req.slot_id;

    RETURN jsonb_build_object(
        'request_id', v_req.id,
        'payment_intent_id', v_req.payment_intent_id,
        'status', CASE WHEN p_reason = 'expired' THEN 'expired' ELSE 'declined' END,
        'success', true
    );
END;
$$;

CREATE OR REPLACE FUNCTION get_coach_request_detail(p_request_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_req booking_requests%ROWTYPE;
    v_out JSONB;
BEGIN
    SELECT * INTO v_req FROM booking_requests WHERE id = p_request_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'request not found';
    END IF;
    IF v_req.coach_id IS DISTINCT FROM my_coach_id() THEN
        RAISE EXCEPTION 'not your request';
    END IF;

    SELECT jsonb_build_object(
        'request_id', v_req.id,
        'status', v_req.status,
        'notes', v_req.notes,
        'film_links', v_req.film_links,
        'athlete', jsonb_build_object(
            'first_name', a.first_name,
            'last_name', a.last_name,
            'grad_year', a.grad_year,
            'positions', a.positions,
            'level', a.level,
            'club_team', a.club_team,
            'height_inches', a.height_inches,
            'goals', a.goals,
            'allergies', a.allergies,
            'medical_notes', a.medical_notes,
            'emergency_contact_name', a.emergency_contact_name,
            'emergency_contact_phone', a.emergency_contact_phone
        )
    ) INTO v_out
    FROM athletes a WHERE a.id = v_req.athlete_id;

    RETURN v_out;
END;
$$;

REVOKE EXECUTE ON FUNCTION accept_booking_request(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION decline_booking_request(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION get_coach_request_detail(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION accept_booking_request(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION decline_booking_request(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION get_coach_request_detail(UUID) TO authenticated;
