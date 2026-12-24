/**
 * App-wide constants. Use these instead of hard-coded strings.
 * PLANS_INBOX_EMAIL: where families forward confirmations (SendGrid inbound
 * parse → process-email). Must match the MX setup for rally-hub.com.
 */
export const PLANS_INBOX_EMAIL = 'plans@rally-hub.com';
export const SITE_URL = 'https://rally-hub.com';
/** Coach sign-up link used in "Invite your coach" messages. */
/**
 * In-app card payments (Stripe). The single client switch: off in 1.0 —
 * families pay coaches directly (cash/Venmo/Zelle), coaches mark lessons paid,
 * and nothing asks for a card or mentions Stripe. Turn on with
 * EXPO_PUBLIC_PAYMENTS_ENABLED=true once Stripe keys + webhooks are live (and
 * set platform_settings.payments_enabled = true on the server).
 */
export const PAYMENTS_ENABLED = process.env.EXPO_PUBLIC_PAYMENTS_ENABLED === 'true';

export const COACH_INVITE_URL = `${SITE_URL}/coaches`;
