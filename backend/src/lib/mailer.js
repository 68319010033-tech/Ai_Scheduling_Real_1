import { AppError } from './errors.js';

export function createBrevoMailer(config) {
  const isConfigured = Boolean(config.brevoApiKey && config.brevoSenderEmail);

  return {
    isConfigured,

    async sendPasswordResetEmail({ toEmail, toName, code, ttlMinutes }) {
      if (!isConfigured) {
        throw new AppError(503, 'EMAIL_NOT_CONFIGURED', 'Transactional email (Brevo) is not configured on this server');
      }

      const payload = {
        sender: {
          email: config.brevoSenderEmail,
          name: config.brevoSenderName || 'AI Scheduling',
        },
        to: [{ email: toEmail, name: toName || toEmail }],
        subject: 'Password Reset Code — AI Scheduling',
        htmlContent: `
          <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px;">
            <h2 style="color: #1e3a5f; margin-bottom: 12px;">Reset Your Password</h2>
            <p>Use the verification code below to reset your AI Scheduling password. This code expires in <strong>${ttlMinutes} minutes</strong>.</p>
            <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; background: #f1f5f9; padding: 16px; text-align: center; border-radius: 8px; margin: 20px 0;">
              ${code}
            </div>
            <p style="color: #64748b; font-size: 13px;">If you did not request a password reset, you can safely ignore this email.</p>
          </div>
        `,
        textContent: `Your AI Scheduling password reset code is: ${code} (expires in ${ttlMinutes} minutes).`,
      };

      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'accept': 'application/json',
          'content-type': 'application/json',
          'api-key': config.brevoApiKey,
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        throw new AppError(502, 'EMAIL_DELIVERY_FAILED', 'Failed to send password reset email via Brevo', {
          providerStatus: res.status,
        });
      }

      return { sent: true };
    },
  };
}
