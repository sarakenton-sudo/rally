import { applyTemplate, type Fallback } from '../../supabase/functions/_shared/templates';

// SMS follows the admin's channels like push and email do (notification_templates.channels).
describe('notification templates: sms channel', () => {
  const fb: Fallback = { title: 'New lead', body: 'New RALLY lead: a@b.com', channels: ['sms'] };
  const row = (channels: string[] | null, is_active = true) =>
    ({ title_template: 'New lead', body_template: 'Lead: {{email}} ({{source}})', channels, is_active });

  it('uses the built-in sms channel when there is no admin row', () => {
    expect(applyTemplate(null, {}, fb)).toMatchObject({ sms: true, push: false, email: false, source: 'fallback' });
  });
  it('sends sms when the admin row lists it', () => {
    expect(applyTemplate(row(['sms']), { email: 'a@b.com', source: 'web' }, fb))
      .toEqual({ title: 'New lead', body: 'Lead: a@b.com (web)', push: false, email: false, sms: true, source: 'template' });
  });
  it('skips sms when the admin removed it from the channels', () => {
    expect(applyTemplate(row(['push']), { email: 'a@b.com' }, fb)).toMatchObject({ sms: false, push: true });
  });
  it('keeps the built-in channels when the row has none', () => {
    expect(applyTemplate(row(null), {}, { ...fb, channels: ['push', 'sms'] })).toMatchObject({ sms: true, push: true, email: false });
  });
  it('never sends sms when the admin switched it off', () => {
    expect(applyTemplate(row(['sms', 'push'], false), {}, fb))
      .toEqual({ title: '', body: '', push: false, email: false, sms: false, source: 'off' });
  });
  it('a fallback without sms leaves sms off', () => {
    expect(applyTemplate(null, {}, { ...fb, channels: ['push', 'email'] }).sms).toBe(false);
  });
});
