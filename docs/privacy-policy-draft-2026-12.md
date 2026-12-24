# Privacy policy: proposed edits (DRAFT, not published)

For Sara to approve. Nothing here is live. Once approved, these edits go into `public/privacy.html`, which is served at rally-hub.com/privacy.
Each edit shows the current text, the proposed text and the reason. I've made no claims about how Anthropic trains on or keeps data. If you want to say anything about that, confirm it with Anthropic's terms first.

**Open question for you:** the legal name. The policy currently says "Quiet Standard Consulting LLC". Confirm the exact name and I'll use it everywhere, including the footer and section 11.

---

## Top of page
- **Effective Date:** change to the date you publish.

## 1. Information We Collect

### Email & Communication Data
**Current:** "If you connect your Gmail account, paste text into the App, or forward emails to plans@rally-hub.com, we process that content to extract tournament, hotel, travel, game, and cancellation information. We use only the content necessary to build your itinerary; we do not read, store, or share unrelated emails."

**Proposed:** "If you paste text into the App or forward emails to plans@rally-hub.com, we process that content to find tournament, hotel, travel, game, and cancellation details. We save the emails you forward, and the details found in them, in your family's inbox in the App so you can review them. We only receive emails you choose to forward. We don't have access to the rest of your inbox."

**Why:** Gmail connect isn't offered in the app (no one is connected). The old text said we don't store emails, but we do store the forwarded email.

## 2. How We Use Your Information
**Current bullet:** "Book and manage lessons, collect required documents, and process lesson payments"

**Proposed:** "Book and manage lessons, collect required documents, and keep track of lesson payments a coach records (families pay coaches directly; RallyHUB does not process payments)"

**Why:** In-app card payments aren't in 1.0.

**Current bullet:** "Extract relevant details from confirmations and schedules you paste or forward"

**Proposed:** "With your permission, use AI to pull details out of confirmations and schedules you paste or forward (see section 5)"

## 4. How We Store and Protect Your Information
**Current (2nd bullet, end):** "…and on iPhone that requires Face ID or your device passcode"

**Proposed:** "…and on iPhone that requires Face ID or your device passcode. A passcode must be set on the iPhone to view saved passwords."

**Why:** The app now refuses to show passwords on a phone with no passcode.

## 5. Email Access → rename to "5. AI and Email Processing"
**Replace the whole section with:**

- "RallyHUB uses AI from Anthropic (Claude) to read what you paste or forward and pull out your booking details. The text is sent to Anthropic for this purpose."
- "Before any text is sent to Anthropic, the App asks for your permission. You can allow it or choose Not now. You can turn it on or off at any time in Settings → Email Forwarding."
- "If AI is off, you can still add everything by hand. Emails you forward are still saved to your family's inbox, but they aren't read by AI until you turn it on."
- "In a shared family, each parent makes their own choice. Emails you forward follow your own setting."
- "We only use this content to build your schedule and travel plans. We never sell it or use it for advertising."

**Why:** This describes the new consent step and how to turn it off (App Store guideline 5.1.2(i)). The Gmail lines are removed because Gmail connect isn't offered.

## 6. Sharing Your Information
**Current service-provider bullet:** "Supabase (database and hosting), Vercel (website hosting), SendGrid (email), Apple and Expo (push notifications), Google (Gmail connection and sign-in, if you use them), and Anthropic (the AI service that reads text you paste or forward to extract schedule and travel details)"

**Proposed:** "Supabase (database, sign-in and file storage), Vercel (website hosting), SendGrid (email), Twilio (text messages), Apple and Expo (push notifications), Apple and Google (sign-in, if you use them), Google (venue and hotel address search), and Anthropic (the AI service that reads text you paste or forward, only if you allow it; see section 5)"

**Why:** Twilio and Google Places are used but weren't listed. Gmail is removed.

## 7. Your Rights
**Current:** "Delete your account at any time in the App: Settings → Account → Delete my account. You can also delete an athlete from their profile"

**Proposed:** "Delete your account at any time in the App: Settings → Account & Co-Parent → Delete my account. Coaches: Business tab → Delete my account. You can also delete an athlete from their profile. If you signed in with Apple, we also revoke RallyHUB's access with Apple."

**Current:** "Revoke connected account access (e.g., Gmail) at any time"

**Proposed:** "Turn AI reading of pasted and forwarded text on or off (section 5)"

**Why:** Gives the real menu path and the coach path, and adds Apple revocation.

## 9. Data Retention
**Current:** "We keep your data while your account is active. When you delete your account, we delete or anonymize your personal data within 30 days, except lesson, payment, and signed-document records that a coach needs for their business records, which are kept as long as needed for those records and to meet legal and tax obligations."

**Proposed:** "We keep your data while your account is active. When you delete your account, we delete your account, photos, saved passwords, and connected sign-in access right away, and delete or anonymize the rest of your personal data within 30 days. If you share your family with a co-parent, the family's athletes, schedule, travel, and saved logins stay with your co-parent. Lesson, payment, and signed-document records that a coach needs for their business records are kept, with your account removed from them, as long as needed for those records and to meet legal and tax obligations."

**Why:** Deletion now works this way: the family is handed to the co-parent, and coach records are kept but no longer linked to your account.

## 1. Credential Vault Data, 8. Children's Privacy, 3. Marketing
No change. The code matches these sections: the view-only 13+ athlete login is now enforced on the server, and per your decision co-parents can view saved logins.
