-- ============================================================
-- 00114
-- Every notification the system sends now reads its admin template
-- (notification_templates, edge functions: _shared/templates.ts) for
-- on/off (is_active), channels (push/email/sms) and wording. This seeds a
-- row for each send path that had hard-coded text, with the same wording
-- the code falls back to, so nothing changes until an admin edits a row.
--
-- New categories: family, fans, invites, payments, operator.
-- Invite emails with designed HTML (referral / co-parent / athlete /
-- early-access) stay in Email Templates (email_templates); only the
-- early-access SMS lives here.
--
-- Re-runnable: inserts use ON CONFLICT (slug) DO NOTHING (keeps admin
-- edits); the updates only touch rows still at their untouched 00033 seed.
-- ============================================================

-- ---------- 1. New templates ----------
INSERT INTO notification_templates
    (slug, category, channels, title_template, body_template, title_char_limit, body_char_limit, variables, is_active, status)
VALUES
-- Families (lesson-reminders): Sunday week ahead, night before
('family_week_ahead', 'family', '{push}',
 'Your week: {{counts}}', '{{items}}', 80, 400,
 '["counts","items"]', true, 'published'),
('family_night_before', 'family', '{push}',
 'Tomorrow', '{{items}}', 80, 400,
 '["items"]', true, 'published'),

-- Fans (lesson-reminders, notify-fans). "venue" is " · Venue" and "watch" is
-- " · Watch on BallerTV" (or empty), "who" is "Drue · " (or empty).
('fan_game_day_first', 'fans', '{push}',
 '{{athlete}} plays today!', '{{tournament}}{{venue}}{{watch}}', 80, 300,
 '["athlete","tournament","venue","watch","day_number"]', true, 'published'),
('fan_game_day_next', 'fans', '{push}',
 '{{tournament}} · Day {{day_number}}', '{{athlete}} is back on the court{{venue}}{{watch}}', 80, 300,
 '["athlete","tournament","day_number","venue","watch"]', true, 'published'),
('fan_stream_live', 'fans', '{push}',
 'Watch {{athlete}} live', '{{tournament}} stream is up on {{stream}}. Tap to watch.', 80, 300,
 '["athlete","tournament","stream"]', true, 'published'),
('fan_new_tournament', 'fans', '{push}',
 'New on {{athlete}}''s schedule', '{{tournament}}, {{dates}}', 80, 300,
 '["athlete","tournament","dates"]', true, 'published'),
('fan_new_tournaments', 'fans', '{push}',
 '{{count}} new tournaments for {{athlete}}', 'Starting with {{tournament}}, {{dates}}', 80, 300,
 '["count","athlete","tournament","dates"]', true, 'published'),
('fan_tournament_update', 'fans', '{push}',
 '{{who}}{{tournament}}', '{{message}}', 80, 600,
 '["who","athlete","tournament","message"]', true, 'published'),

-- Invites (send-fan-invite, coach-add-client, send-invite SMS)
('fan_invite', 'invites', '{email}',
 'Follow {{athlete}}''s volleyball season on RallyHUB',
 '{{from}} invited you to follow {{athlete}}''s season on RallyHUB: every tournament''s dates and location, and live stream and ticket links, all in one place.', 100, 600,
 '["from","athlete","guest","code"]', true, 'published'),
('coach_client_invite', 'invites', '{email}',
 '{{coach}} added {{athlete}} on RallyHUB',
 '{{coach}} uses RallyHUB to schedule lessons and keep waivers on file. Create your free account with this email address ({{parent_email}}) and {{athlete}} will already be connected, so you can see open times and book.', 100, 600,
 '["coach","athlete","parent_email","book_url"]', true, 'published'),
('early_access_invite_sms', 'invites', '{sms}',
 'RALLY invite', 'You''ve been invited to RALLY! Create your account: {{signup_url}}', 50, 160,
 '["signup_url"]', true, 'published'),

-- Lessons (coach-add-client, notify-coach-joined)
('coach_client_welcome', 'lessons', '{push,email}',
 '{{coach}} added you as a client', 'You''re connected with {{coach}} on RallyHUB. See open times and book lessons from the app.', 80, 300,
 '["coach"]', true, 'published'),
('coach_signature_request', 'lessons', '{push,email}',
 '{{coach}}: please sign for {{athlete}}', '{{coach}} needs {{athlete}}''s lesson terms and release signed before the next lesson. It takes a minute, and it stays on file.', 80, 300,
 '["coach","athlete"]', true, 'published'),
('coach_joined', 'lessons', '{push,email}',
 '{{coach}} joined RallyHUB', '{{coach}} accepted your invite{{for_athlete}}. You can see their open times and book lessons now.', 80, 300,
 '["coach","athlete","for_athlete"]', true, 'published'),

-- Email import (process-email via send-notification, AI-consent nudge)
('email_coach_announcement', 'email', '{push}',
 'Coach Announcement', '{{message}}', 80, 300,
 '["message","summary","sender","subject"]', true, 'published'),
('ai_consent_needed', 'email', '{push,email}',
 'Turn on AI to import your emails',
 'We saved {{email_subject}} in your RallyHUB inbox but didn''t read it, because AI reading is off. To pull out booking details automatically, turn it on in Settings > Forward Your Details. RallyHUB uses AI from Anthropic (Claude) for this.', 80, 400,
 '["email_subject"]', true, 'published'),

-- Payments (charge-due-bookings; payments are off in 1.0)
('payment_method_needed', 'payments', '{email}',
 'Add a payment method for {{athlete}}''s lesson',
 E'{{coach}} confirmed a lesson, but there''s no payment method on file.\nOpen RallyHUB → My Coaches to add one.', 100, 400,
 '["athlete","coach"]', true, 'published'),
('payment_failed', 'payments', '{email}',
 'Payment didn''t go through for {{athlete}}''s lesson',
 E'We couldn''t charge your payment method for the lesson with {{coach}}{{on_when}}: {{error}}\nUpdate it in RallyHUB → My Coaches. We''ll try again in {{retry_hours}} hours.', 100, 400,
 '["athlete","coach","on_when","when","error","retry_hours"]', true, 'published'),

-- Operator (notify-new-lead: text to the owner)
('new_lead_alert', 'operator', '{sms}',
 'New RALLY lead', 'New RALLY lead: {{email}} (source: {{source}})', 50, 160,
 '["email","source"]', true, 'published')
ON CONFLICT (slug) DO NOTHING;

-- ---------- 2. Email-import pushes: show the AI summary ----------
-- process-email sends {{message}} = the AI summary, or the generic
-- "... from sender: subject" line when there is none (what the code always did).
-- The 00033 seeds never showed the summary; fix them only if untouched.
UPDATE notification_templates
   SET body_template = '{{message}}', body_char_limit = 300,
       variables = '["message","summary","sender","subject"]'
 WHERE version = 1
   AND (slug, body_template) IN (
       ('hotel_booking_detected',       'New stay and play email from {{sender}}: "{{subject}}"'),
       ('travel_confirmation_detected', 'New travel confirmation from {{sender}}: "{{subject}}"'),
       ('schedule_change',              'Schedule update from {{sender}}: "{{subject}}"'));

-- ---------- 3. coach_announcement slug collision ----------
-- 00033 seeded 'coach_announcement' for forwarded coach emails ({{summary}}),
-- so 00084's open-lesson-times row never landed and announce-slots has been
-- using title "Coach Announcement" and push only. Forwarded coach emails now
-- use 'email_coach_announcement' (above); give this row announce-slots'
-- wording and variables. Channels are left as they are (push) so delivery
-- doesn't change; add email from the admin when wanted.
UPDATE notification_templates
   SET category = 'lessons',
       title_template = '{{coach}} has open lesson times',
       body_template = '{{message}}',
       title_char_limit = 80, body_char_limit = 600,
       variables = '["coach","message","link"]'
 WHERE slug = 'coach_announcement'
   AND version = 1
   AND body_template = '{{summary}}';
