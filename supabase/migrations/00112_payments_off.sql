-- ============================================================
-- 1.0: in-app payments off — families pay coaches directly
--
--   * platform_settings.payments_enabled (default false) — the server switch.
--     Edge functions stripe-connect / payment-method / charge-due-bookings
--     refuse with 403 payments_disabled while it's off (_shared/stripe.ts
--     paymentsEnabled()). Flip to true together with the app's
--     EXPO_PUBLIC_PAYMENTS_ENABLED when Stripe returns (1.1).
--   * schedule_booking_charge() only schedules an in-app charge when payments
--     are on AND the coach has Stripe charges enabled; otherwise
--     charge_due_at = NULL (which also lets the coach's unpaid-lesson nudge
--     fire — needsUnpaidNudge skips bookings with a scheduled charge).
--   * coach_create_booking() never schedules an in-app charge while off.
--   * Backfill: clear scheduled charges on bookings nothing was charged for.
--   * Platform Terms + default release: RallyHUB doesn't process payments.
--     Bumps policies_updated_at for coaches with a current acceptance signed on
--     the old platform text, so those families re-accept on their next request.
--
-- Idempotent; paste into the SQL Editor (one transaction). Re-running is a
-- no-op for the bump (old acceptances are already outdated after the first run).
-- ============================================================

ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS payments_enabled BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION payments_enabled()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT COALESCE((SELECT payments_enabled FROM platform_settings WHERE id), false); $$;
GRANT EXECUTE ON FUNCTION payments_enabled() TO anon, authenticated;

-- ---- schedule_booking_charge (from 00071; only the charge_due_at gate changed) ----
CREATE OR REPLACE FUNCTION schedule_booking_charge()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_coach coaches%ROWTYPE;
    v_slot  slots%ROWTYPE;
BEGIN
    IF TG_OP = 'UPDATE' AND (NEW.slot_id = OLD.slot_id OR NEW.payment_status NOT IN ('pending', 'failed')) THEN
        RETURN NEW;
    END IF;
    SELECT * INTO v_coach FROM coaches WHERE id = NEW.coach_id;
    SELECT * INTO v_slot  FROM slots   WHERE id = NEW.slot_id;
    IF TG_OP = 'INSERT' THEN
        -- The old flow marked new bookings 'authorized' (card hold). Now nothing
        -- is collected until the scheduled charge runs.
        IF NEW.payment_status = 'authorized' THEN NEW.payment_status := 'pending'; END IF;
    END IF;
    -- No in-app charge unless payments are on and the coach can take them:
    -- the family pays the coach directly and the coach marks it paid.
    IF NOT payments_enabled() OR NOT COALESCE(v_coach.stripe_charges_enabled, false) THEN
        NEW.charge_due_at := NULL;
        RETURN NEW;
    END IF;
    NEW.charge_due_at := CASE v_coach.payment_timing
        WHEN 'hours_before' THEN GREATEST(now(), v_slot.starts_at - make_interval(hours => v_coach.payment_hours_before))
        WHEN 'after_lesson' THEN v_slot.ends_at + interval '2 hours'
        ELSE now()
    END;
    RETURN NEW;
END;
$$;

-- ---- coach_create_booking (from 00096; only the charge-in-app check changed) ----
CREATE OR REPLACE FUNCTION coach_create_booking(
    p_athlete_id      UUID,
    p_session_type_id UUID,
    p_slot_id         UUID DEFAULT NULL,     -- existing open slot, or…
    p_starts_at       TIMESTAMPTZ DEFAULT NULL,  -- …a new time
    p_ends_at         TIMESTAMPTZ DEFAULT NULL,
    p_facility_id     UUID DEFAULT NULL,
    p_notes           TEXT DEFAULT NULL,
    p_charge_in_app   BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_coach   UUID := my_coach_id();
    v_parent  UUID;
    v_conn    UUID;
    v_stype   session_types%ROWTYPE;
    v_slot    slots%ROWTYPE;
    v_req_id  UUID;
    v_bk_id   UUID;
BEGIN
    IF v_coach IS NULL THEN RAISE EXCEPTION 'not a coach'; END IF;

    SELECT br.parent_user_id INTO v_parent
      FROM booking_requests br
     WHERE br.coach_id = v_coach AND br.athlete_id = p_athlete_id
     ORDER BY br.created_at DESC LIMIT 1;
    IF v_parent IS NULL THEN
        RAISE EXCEPTION 'This athlete hasn''t booked with you yet — their family needs to request a first lesson so they can sign your terms.';
    END IF;
    SELECT id INTO v_conn FROM coach_connections WHERE coach_id = v_coach AND parent_user_id = v_parent;

    SELECT * INTO v_stype FROM session_types WHERE id = p_session_type_id AND coach_id = v_coach AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pick one of your active lesson types'; END IF;

    IF p_slot_id IS NOT NULL THEN
        SELECT * INTO v_slot FROM slots WHERE id = p_slot_id AND coach_id = v_coach FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'That time isn''t one of your slots'; END IF;
        IF v_slot.status NOT IN ('open', 'held') OR v_slot.seats_taken >= v_slot.seats_total THEN
            RAISE EXCEPTION 'That time is already full';
        END IF;
        IF array_length(v_slot.eligible_session_type_ids, 1) > 0 AND NOT (p_session_type_id = ANY (v_slot.eligible_session_type_ids)) THEN
            RAISE EXCEPTION 'That time isn''t open for this lesson type';
        END IF;
    ELSE
        IF p_starts_at IS NULL OR p_ends_at IS NULL OR p_ends_at <= p_starts_at THEN
            RAISE EXCEPTION 'Pick a start and end time';
        END IF;
        IF p_facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM facilities WHERE id = p_facility_id AND coach_id = v_coach) THEN
            RAISE EXCEPTION 'Pick one of your facilities';
        END IF;
        -- A private block for this family only (not shown on the booking page).
        INSERT INTO slots (coach_id, facility_id, session_type_id, eligible_session_type_ids, starts_at, ends_at,
                           status, seats_total, seats_taken, visibility, shared_with_connection_id)
        VALUES (v_coach, p_facility_id, p_session_type_id, ARRAY[p_session_type_id], p_starts_at, p_ends_at,
                'open', GREATEST(v_stype.capacity, 1), 0, 'individual', v_conn)
        RETURNING * INTO v_slot;
    END IF;

    -- Request row (already accepted). The booking_requests trigger enforces the
    -- coach agreement, the family's signed terms/release, and health info.
    INSERT INTO booking_requests (coach_id, parent_user_id, athlete_id, session_type_id, slot_id, notes,
                                  status, accepted_terms_version, expires_at)
    VALUES (v_coach, v_parent, p_athlete_id, p_session_type_id, v_slot.id, NULLIF(trim(p_notes), ''),
            'accepted', 'coach-booked', now())
    RETURNING id INTO v_req_id;

    -- Booking a held time uses up the hold.
    UPDATE slots
       SET seats_taken = seats_taken + 1,
           status = CASE WHEN seats_taken + 1 >= seats_total THEN 'booked' ELSE 'open' END,
           held_for = NULL, hold_note = NULL, held_at = NULL
     WHERE id = v_slot.id;

    INSERT INTO bookings (request_id, coach_id, parent_user_id, athlete_id, slot_id, price_cents, payment_status, status)
    VALUES (v_req_id, v_coach, v_parent, p_athlete_id, v_slot.id, v_stype.price_cents, 'pending', 'confirmed')
    RETURNING id INTO v_bk_id;

    -- Collect directly (or payments are off platform-wide) → no scheduled in-app charge.
    IF NOT p_charge_in_app OR NOT payments_enabled() THEN
        UPDATE bookings SET charge_due_at = NULL WHERE id = v_bk_id;
    END IF;

    RETURN jsonb_build_object('booking_id', v_bk_id, 'request_id', v_req_id, 'slot_id', v_slot.id);
END;
$$;
GRANT EXECUTE ON FUNCTION coach_create_booking(UUID, UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, UUID, TEXT, BOOLEAN) TO authenticated;

-- ---- Backfill: nothing was ever charged for these — stop scheduling a charge ----
UPDATE bookings SET charge_due_at = NULL
 WHERE stripe_charge_id IS NULL
   AND payment_status IN ('pending', 'authorized')
   AND charge_due_at IS NOT NULL;

-- ---- Default participant release (from 00069; only the last line changed) ----
CREATE OR REPLACE FUNCTION default_coach_release()
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$ SELECT $t$PARTICIPANT RELEASE AND ASSUMPTION OF RISK — {{coach}}

Please read carefully. By accepting, you give up certain legal rights.

1. Assumption of risk. Volleyball and athletic training involve inherent risks, including falls, collisions, being struck by a ball, sprains, fractures, concussions, and other injuries, some of which can be serious. I understand these risks and voluntarily choose to have the athlete participate.

2. Fitness to participate. I confirm the athlete is physically able to participate and I will tell Coach about any condition that affects safe participation.

3. Release. To the fullest extent allowed by law, I release {{coach}} ("Coach"), and the facilities used for lessons, from claims for injury, illness, or property loss arising from participation in lessons, except those caused by gross negligence or willful misconduct.

4. Medical treatment. If the athlete needs medical attention and I cannot be reached, I authorize Coach to seek emergency medical treatment for the athlete, and I accept responsibility for its cost.

5. Parent or guardian. If the athlete is under 18, I confirm I am the athlete's parent or legal guardian and I accept this release on the athlete's behalf and my own.

6. Scope. This release covers all lessons, clinics, and camps booked with Coach through RallyHUB until I revoke it in writing or Coach issues a new version.

7. Severability. If any part of this release is found unenforceable, the rest remains in effect.

RallyHUB provides booking and scheduling tools, does not process payments, and is not a party to the coaching relationship.$t$ $$;

-- ---- Platform terms for families (from 00069; sections 1 and 6 changed) ----
CREATE OR REPLACE FUNCTION default_platform_terms()
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$ SELECT $t$RALLYHUB PLATFORM TERMS

RallyHUB is operated by Quiet Standard Consulting LLC ("RallyHUB"). By booking a lesson through RallyHUB you agree:

1. RallyHUB is a technology platform. It provides scheduling and messaging tools. RallyHUB does not provide coaching, instruction, supervision, or facilities, and is not a party to the agreement between you and the coach.

2. Coaches are independent. Coaches are independent businesses, not employees, agents, or contractors of RallyHUB. RallyHUB does not supervise or control how lessons are conducted.

3. Verification. Any credential, certification, or background status shown on a coach's profile is provided by the coach or a third party. RallyHUB does not guarantee a coach's qualifications, conduct, or safety, and you are responsible for choosing a coach.

4. Release and indemnity. To the fullest extent allowed by law, you release RallyHUB and its owners, officers, and employees from all claims arising from lessons, coaches, facilities, or participation, and you agree to indemnify and hold RallyHUB harmless from claims brought by you or the athlete arising from them.

5. Limitation of liability. To the fullest extent allowed by law, RallyHUB is not liable for indirect, incidental, or consequential damages, and RallyHUB's total liability for any claim is limited to the fees RallyHUB received for the booking at issue.

6. Payments. You pay the coach directly (for example cash, Venmo, or Zelle). RallyHUB does not process, hold, or refund payments; prices, payment timing, and refunds are between you and the coach and follow the coach's terms.

7. Health information. The allergies, medical notes, and emergency contact you provide are shared with coaches you book so they can respond in an emergency. Keep them accurate.

8. Disputes. Questions about a lesson go to the coach first. RallyHUB may help, but is not obligated to resolve disputes between families and coaches.$t$ $$;

-- ---- Re-accept: outdate acceptances signed on the old platform text ----
-- has_accepted_coach_policies() compares policy_acceptances.policies_version to
-- coaches.policies_updated_at (per coach), so bumping it makes those families
-- sign again on their next lesson request. Only coaches with a still-current
-- acceptance on different platform text are bumped → re-running is a no-op.
UPDATE coaches c
   SET policies_updated_at = now()
 WHERE EXISTS (
     SELECT 1 FROM policy_acceptances pa
      WHERE pa.coach_id = c.id
        AND pa.policies_version >= c.policies_updated_at
        AND pa.platform_text IS DISTINCT FROM default_platform_terms()
 );
