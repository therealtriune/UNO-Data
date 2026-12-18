import type { AppConfig } from '../config.js';

export interface SendEmailResult {
  sent: boolean;
  provider: 'resend' | 'none';
  messageId?: string;
  warning?: string;
}

export async function sendResendEmail(
  config: AppConfig,
  params: {
    to: string;
    subject: string;
    html: string;
    text?: string;
  }
): Promise<SendEmailResult> {
  const apiKey = config.email.resendApiKey;
  if (!apiKey) {
    return {
      sent: false,
      provider: 'none',
      warning: 'Email delivery is not configured in UNO Data yet. Share link is available manually.',
    };
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: config.email.fromEmail,
      to: [params.to],
      subject: params.subject,
      html: params.html,
      text: params.text,
    }),
  });

  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(`Resend email failed (${res.status}): ${bodyText.slice(0, 260)}`);
  }

  let parsed: { id?: string } = {};
  try {
    parsed = JSON.parse(bodyText) as { id?: string };
  } catch {
    // ignore parse error
  }

  return {
    sent: true,
    provider: 'resend',
    messageId: parsed.id,
  };
}

export async function sendDashboardInviteEmail(
  config: AppConfig,
  params: {
    to: string;
    dashboardTitle: string;
    dashboardUrl: string;
    brandName?: string;
    role: 'viewer' | 'editor';
    note?: string;
  }
): Promise<SendEmailResult> {
  const brand = params.brandName || 'UNO Marketing Creative';
  const safeTitle = params.dashboardTitle.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeNote = params.note ? params.note.replace(/</g, '&lt;').replace(/>/g, '&gt;') : '';

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:32px 16px;background:#FBF1E7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#231C18;">
  <div style="max-width:560px;margin:0 auto;background:#FFFCF8;border:1px solid #E7DACB;border-radius:14px;padding:32px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#FA6F61;margin-bottom:8px;">
      ${brand}
    </div>
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#1C1613;">
      You&rsquo;ve been invited to view &ldquo;${safeTitle}&rdquo;
    </h1>
    <p style="margin:0 0 16px;font-size:14.5px;line-height:1.6;color:#5B504A;">
      A live marketing performance dashboard has been shared with <strong>${params.to}</strong> (${params.role} access).
      Sign in securely with your email address &mdash; no password required.
    </p>
    ${safeNote ? `<div style="background:#FBF1E7;border-left:3px solid #FA6F61;padding:12px 14px;border-radius:6px;margin-bottom:20px;font-size:14px;color:#231C18;">${safeNote}</div>` : ''}
    <div style="margin:24px 0;">
      <a href="${params.dashboardUrl}" style="display:inline-block;background:#FA6F61;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14.5px;padding:12px 24px;border-radius:9px;">
        Open Live Dashboard &rarr;
      </a>
    </div>
    <p style="margin:20px 0 0;font-size:12px;color:#8A7D75;line-height:1.5;">
      Direct link: <a href="${params.dashboardUrl}" style="color:#1F6B5C;">${params.dashboardUrl}</a><br/>
      Sent via UNO Data (${config.appUrl})
    </p>
  </div>
</body>
</html>`;

  return sendResendEmail(config, {
    to: params.to,
    subject: `${brand}: "${params.dashboardTitle}" dashboard shared with you`,
    html,
    text: `You have been invited to view "${params.dashboardTitle}" (${params.role} access).\n\nOpen dashboard: ${params.dashboardUrl}`,
  });
}

export async function sendDashboardLoginCodeEmail(
  config: AppConfig,
  params: {
    to: string;
    dashboardTitle: string;
    code: string;
    magicUrl: string;
    brandName?: string;
  }
): Promise<SendEmailResult> {
  const brand = params.brandName || 'UNO Marketing Creative';
  const safeTitle = params.dashboardTitle.replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:32px 16px;background:#FBF1E7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#231C18;">
  <div style="max-width:540px;margin:0 auto;background:#FFFCF8;border:1px solid #E7DACB;border-radius:14px;padding:32px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#1F6B5C;margin-bottom:8px;">
      ${brand} &middot; Secure Sign-In
    </div>
    <h1 style="margin:0 0 10px;font-size:20px;color:#1C1613;">
      Your sign-in code for &ldquo;${safeTitle}&rdquo;
    </h1>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#5B504A;">
      Enter this 6-digit code in your browser (expires in 15 minutes), or click the button below for 1-click access:
    </p>
    <div style="text-align:center;background:#FBF1E7;border:1px solid #E7DACB;border-radius:10px;padding:18px;margin-bottom:20px;">
      <span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:32px;font-weight:800;letter-spacing:0.25em;color:#1C1613;">
        ${params.code}
      </span>
    </div>
    <div style="text-align:center;margin-bottom:18px;">
      <a href="${params.magicUrl}" style="display:inline-block;background:#1F6B5C;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:11px 22px;border-radius:9px;">
        1-Click Open Dashboard &rarr;
      </a>
    </div>
    <p style="margin:0;font-size:12px;color:#8A7D75;">
      If you didn&rsquo;t request access to this report, you can safely ignore this email.
    </p>
  </div>
</body>
</html>`;

  return sendResendEmail(config, {
    to: params.to,
    subject: `${params.code} is your sign-in code for "${params.dashboardTitle}"`,
    html,
    text: `Your sign-in code for "${params.dashboardTitle}" is ${params.code} (expires in 15 minutes).\n\nOr open directly: ${params.magicUrl}`,
  });
}

function escapeHtmlText(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendVerificationEmail(
  config: AppConfig,
  params: { to: string; name: string; verifyUrl: string }
): Promise<SendEmailResult> {
  const safeName = escapeHtmlText(params.name || 'there');
  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:32px 16px;background:#FBF1E7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#231C18;">
  <div style="max-width:540px;margin:0 auto;background:#FFFCF8;border:1px solid #E7DACB;border-radius:14px;padding:32px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#FA6F61;margin-bottom:8px;">
      UNO Data
    </div>
    <h1 style="margin:0 0 10px;font-size:22px;color:#1C1613;">
      Verify your email address
    </h1>
    <p style="margin:0 0 20px;font-size:14.5px;line-height:1.6;color:#5B504A;">
      Hi ${safeName}, welcome to UNO Data. Confirm your email address below to verify your workspace account (link expires in 24 hours).
    </p>
    <div style="margin:24px 0;">
      <a href="${params.verifyUrl}" style="display:inline-block;background:#FA6F61;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14.5px;padding:12px 24px;border-radius:9px;">
        Verify Email Address &rarr;
      </a>
    </div>
    <p style="margin:18px 0 0;font-size:12px;color:#8A7D75;line-height:1.5;">
      Direct link: <a href="${params.verifyUrl}" style="color:#1F6B5C;">${params.verifyUrl}</a>
    </p>
  </div>
</body>
</html>`;

  return sendResendEmail(config, {
    to: params.to,
    subject: 'Verify your UNO Data email address',
    html,
    text: `Hi ${params.name || 'there'},\n\nVerify your UNO Data email address: ${params.verifyUrl}\n\nThis link expires in 24 hours.`,
  });
}

export async function sendPasswordResetEmail(
  config: AppConfig,
  params: { to: string; name: string; resetUrl: string }
): Promise<SendEmailResult> {
  const safeName = escapeHtmlText(params.name || 'there');
  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:32px 16px;background:#FBF1E7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#231C18;">
  <div style="max-width:540px;margin:0 auto;background:#FFFCF8;border:1px solid #E7DACB;border-radius:14px;padding:32px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#1F6B5C;margin-bottom:8px;">
      UNO Data Security
    </div>
    <h1 style="margin:0 0 10px;font-size:22px;color:#1C1613;">
      Reset your password
    </h1>
    <p style="margin:0 0 20px;font-size:14.5px;line-height:1.6;color:#5B504A;">
      Hi ${safeName}, we received a request to reset your UNO Data password. Click below to choose a new password (expires in 1 hour).
    </p>
    <div style="margin:24px 0;">
      <a href="${params.resetUrl}" style="display:inline-block;background:#1C1613;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14.5px;padding:12px 24px;border-radius:9px;">
        Reset Password &rarr;
      </a>
    </div>
    <p style="margin:18px 0 0;font-size:12px;color:#8A7D75;line-height:1.5;">
      If you did not request a password reset, you can safely ignore this email.<br/>
      Direct link: <a href="${params.resetUrl}" style="color:#1F6B5C;">${params.resetUrl}</a>
    </p>
  </div>
</body>
</html>`;

  return sendResendEmail(config, {
    to: params.to,
    subject: 'Reset your UNO Data password',
    html,
    text: `Hi ${params.name || 'there'},\n\nReset your UNO Data password here (expires in 1 hour): ${params.resetUrl}\n\nIf you did not request this, ignore this email.`,
  });
}

export async function sendWorkspaceInviteEmail(
  config: AppConfig,
  params: {
    to: string;
    workspaceName: string;
    inviterName: string;
    role: string;
    clientScope?: string | null;
    inviteUrl: string;
  }
): Promise<SendEmailResult> {
  const safeWs = escapeHtmlText(params.workspaceName);
  const safeInviter = escapeHtmlText(params.inviterName || 'Your team');
  const roleLabel =
    params.role === 'client'
      ? `Client Portal${params.clientScope ? ` (${escapeHtmlText(params.clientScope)})` : ''}`
      : escapeHtmlText(params.role.charAt(0).toUpperCase() + params.role.slice(1));

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:32px 16px;background:#FBF1E7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#231C18;">
  <div style="max-width:560px;margin:0 auto;background:#FFFCF8;border:1px solid #E7DACB;border-radius:14px;padding:32px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#FA6F61;margin-bottom:8px;">
      UNO Data Invitation
    </div>
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#1C1613;">
      Join &ldquo;${safeWs}&rdquo; on UNO Data
    </h1>
    <p style="margin:0 0 18px;font-size:14.5px;line-height:1.6;color:#5B504A;">
      <strong>${safeInviter}</strong> invited <strong>${escapeHtmlText(params.to)}</strong> to join <strong>${safeWs}</strong> with <strong>${roleLabel}</strong> access.
    </p>
    <div style="margin:24px 0;">
      <a href="${params.inviteUrl}" style="display:inline-block;background:#FA6F61;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14.5px;padding:12px 24px;border-radius:9px;">
        Accept Invitation &rarr;
      </a>
    </div>
    <p style="margin:18px 0 0;font-size:12px;color:#8A7D75;line-height:1.5;">
      Direct link: <a href="${params.inviteUrl}" style="color:#1F6B5C;">${params.inviteUrl}</a><br/>
      This invitation expires in 7 days.
    </p>
  </div>
</body>
</html>`;

  return sendResendEmail(config, {
    to: params.to,
    subject: `You're invited to join "${params.workspaceName}" on UNO Data`,
    html,
    text: `${params.inviterName} invited you to join "${params.workspaceName}" on UNO Data (${params.role} access).\n\nAccept invitation: ${params.inviteUrl}`,
  });
}

