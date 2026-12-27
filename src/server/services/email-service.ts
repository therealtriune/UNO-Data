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
    replyTo?: string;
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
      ...(params.replyTo ? { reply_to: params.replyTo } : {}),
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
    themePreset?: string | null;
    brandColor?: string | null;
    logoUrl?: string | null;
  }
): Promise<SendEmailResult> {
  const safeWs = escapeHtmlText(params.workspaceName);
  const safeInviter = escapeHtmlText(params.inviterName || 'Your team');
  const roleLabel =
    params.role === 'client'
      ? `Client Portal${params.clientScope ? ` (${escapeHtmlText(params.clientScope)})` : ''}`
      : escapeHtmlText(params.role.charAt(0).toUpperCase() + params.role.slice(1));

  const isKeck = params.themePreset === 'keck_usc';
  const isAdstronaut = params.themePreset === 'adstronaut';
  const rawLogo =
    params.logoUrl ||
    (isKeck ? '/keck-medicine-usc-logo.png' : isAdstronaut ? '/adstronaut-marketing-logo.png' : null);
  const resolvedLogoUrl = rawLogo
    ? /^https?:\/\//i.test(rawLogo)
      ? rawLogo
      : `${config.appUrl}${rawLogo.startsWith('/') ? '' : '/'}${rawLogo}`
    : null;

  const pageBg = isKeck ? '#FAF7F2' : isAdstronaut ? '#070C15' : '#FBF1E7';
  const cardBg = isKeck ? '#FFFFFF' : isAdstronaut ? '#0B1220' : '#FFFCF8';
  const cardBorder = isKeck ? '#E5D8CA' : isAdstronaut ? '#273244' : '#E7DACB';
  const topStrip = isKeck
    ? '<div style="height:5px;background:linear-gradient(90deg,#990000 0%,#990000 68%,#FFCC00 100%);margin:-32px -32px 24px;border-radius:14px 14px 0 0;"></div>'
    : isAdstronaut
    ? '<div style="height:4px;background:linear-gradient(90deg,#000000 0%,#2E3D59 50%,#DCDCDC 100%);margin:-32px -32px 24px;border-radius:14px 14px 0 0;"></div>'
    : '';
  const logoBlock = resolvedLogoUrl
    ? isAdstronaut
      ? `<div style="margin-bottom:18px;padding-bottom:16px;border-bottom:1px solid ${cardBorder};">
          <img src="${escapeHtmlText(resolvedLogoUrl)}" alt="${safeWs}" style="height:48px;width:48px;display:block;border-radius:10px;border:1px solid #DCDCDC38;background:#000000;" />
        </div>`
      : `<div style="margin-bottom:18px;padding-bottom:16px;border-bottom:1px solid ${cardBorder};">
          <img src="${escapeHtmlText(resolvedLogoUrl)}" alt="${safeWs}" style="max-height:34px;max-width:260px;width:auto;display:block;" />
        </div>`
    : '';
  const eyebrowColor = isKeck ? '#990000' : isAdstronaut ? '#DCDCDC' : '#FA6F61';
  const eyebrowText =
    isKeck || isAdstronaut ? `${safeWs} &middot; Powered by UNO Data` : 'UNO Data Invitation';
  const headingColor = isKeck ? '#231414' : isAdstronaut ? '#FAFAFA' : '#1C1613';
  const bodyColor = isKeck ? '#4A3838' : isAdstronaut ? '#C8D0DD' : '#5B504A';
  const ctaBg = isKeck ? '#990000' : isAdstronaut ? '#DCDCDC' : params.brandColor || '#FA6F61';
  const ctaColor = isAdstronaut ? '#000000' : '#FFFFFF';
  const linkColor = isKeck ? '#990000' : isAdstronaut ? '#DCDCDC' : '#1F6B5C';
  const footerNote =
    isKeck || isAdstronaut
      ? `<div style="margin-top:22px;padding-top:16px;border-top:1px solid ${cardBorder};font-size:11.5px;color:${isAdstronaut ? '#94A3B8' : '#7A6666'};line-height:1.5;">
          <strong style="color:${isAdstronaut ? '#FAFAFA' : '#990000'};">${safeWs}</strong> Analytics Workspace &middot; Powered by <strong style="color:${isAdstronaut ? '#DCDCDC' : '#231414'};">UNO Data</strong>
        </div>`
      : '';

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:32px 16px;background:${pageBg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:${headingColor};">
  <div style="max-width:560px;margin:0 auto;background:${cardBg};border:1px solid ${cardBorder};border-radius:14px;padding:32px;overflow:hidden;">
    ${topStrip}
    ${logoBlock}
    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${eyebrowColor};margin-bottom:8px;">
      ${eyebrowText}
    </div>
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:${headingColor};">
      Join &ldquo;${safeWs}&rdquo; on UNO Data
    </h1>
    <p style="margin:0 0 18px;font-size:14.5px;line-height:1.6;color:${bodyColor};">
      <strong>${safeInviter}</strong> invited <strong>${escapeHtmlText(params.to)}</strong> to join <strong>${safeWs}</strong> with <strong>${roleLabel}</strong> access.
    </p>
    <div style="margin:24px 0;">
      <a href="${params.inviteUrl}" style="display:inline-block;background:${ctaBg};color:${ctaColor};text-decoration:none;font-weight:600;font-size:14.5px;padding:12px 24px;border-radius:9px;${isKeck ? 'border-bottom:2px solid #FFCC00;' : ''}">
        Accept Invitation &rarr;
      </a>
    </div>
    <p style="margin:18px 0 0;font-size:12px;color:#8A7D75;line-height:1.5;">
      Direct link: <a href="${params.inviteUrl}" style="color:${linkColor};">${params.inviteUrl}</a><br/>
      This invitation expires in 7 days.
    </p>
    ${footerNote}
  </div>
</body>
</html>`;

  return sendResendEmail(config, {
    to: params.to,
    subject: `You're invited to join "${params.workspaceName}" on UNO Data`,
    html,
    text: `${params.inviterName} invited you to join "${params.workspaceName}" on UNO Data (${params.role} access).\n\nAccept invitation: ${params.inviteUrl}\n\nPowered by UNO Data`,
    replyTo: 'support@unomarketing.net',
  });
}

export async function sendWaitlistConfirmationEmail(
  config: AppConfig,
  params: {
    to: string;
    name?: string;
    company?: string;
  }
): Promise<SendEmailResult> {
  const safeName = escapeHtmlText(params.name?.trim() || 'there');
  const safeCompany = params.company?.trim() ? ` for <strong>${escapeHtmlText(params.company.trim())}</strong>` : '';
  const lookerUrl = `${config.appUrl}/looker-studio`;

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:32px 16px;background:#FBF1E7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#231C18;">
  <div style="max-width:560px;margin:0 auto;background:#FFFCF8;border:1px solid #E7DACB;border-radius:14px;padding:32px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#1F6B5C;margin-bottom:8px;">
      UNO Data Waitlist
    </div>
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#1C1613;">
      You&rsquo;re on the waitlist
    </h1>
    <p style="margin:0 0 16px;font-size:14.5px;line-height:1.6;color:#5B504A;">
      Hi ${safeName}, thanks for requesting access to UNO Data${safeCompany}. Our team reviews requests individually and will email you a personal invitation link when a spot is ready.
    </p>
    <p style="margin:0 0 20px;font-size:13.5px;line-height:1.55;color:#5B504A;">
      Questions or need access for an active client account? Reply to <a href="mailto:support@unomarketing.net" style="color:#1F6B5C;">support@unomarketing.net</a>.
    </p>
    <div style="margin:20px 0 0;">
      <a href="${lookerUrl}" style="display:inline-block;background:#1C1613;color:#FFFCF8;text-decoration:none;font-weight:600;font-size:13.5px;padding:10px 20px;border-radius:9px;">
        View Looker Studio Overview &rarr;
      </a>
    </div>
  </div>
</body>
</html>`;

  return sendResendEmail(config, {
    to: params.to,
    subject: 'You are on the UNO Data waitlist',
    html,
    text: `Hi ${params.name?.trim() || 'there'}, thanks for requesting access to UNO Data. Our team reviews requests individually and will send a personal invitation link when your spot is ready. Questions? Email support@unomarketing.net.`,
    replyTo: 'support@unomarketing.net',
  });
}

export async function sendWaitlistAdminNotificationEmail(
  config: AppConfig,
  params: {
    to: string;
    applicantEmail: string;
    name?: string;
    company?: string;
    useCase?: string;
    source?: string;
    notes?: string;
  }
): Promise<SendEmailResult> {
  const safeEmail = escapeHtmlText(params.applicantEmail);
  const safeName = escapeHtmlText(params.name?.trim() || 'Not provided');
  const safeCompany = escapeHtmlText(params.company?.trim() || 'Not provided');
  const safeUseCase = escapeHtmlText(params.useCase?.trim() || 'General');
  const safeSource = escapeHtmlText(params.source?.trim() || 'web');
  const safeNotes = params.notes?.trim() ? escapeHtmlText(params.notes.trim()) : '';

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:32px 16px;background:#FBF1E7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#231C18;">
  <div style="max-width:560px;margin:0 auto;background:#FFFCF8;border:1px solid #E7DACB;border-radius:14px;padding:32px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#FA6F61;margin-bottom:8px;">
      New Waitlist Request
    </div>
    <h1 style="margin:0 0 14px;font-size:20px;color:#1C1613;">${safeEmail}</h1>
    <ul style="margin:0 0 16px;padding-left:18px;font-size:14px;line-height:1.7;color:#5B504A;">
      <li><strong>Name:</strong> ${safeName}</li>
      <li><strong>Company:</strong> ${safeCompany}</li>
      <li><strong>Use case:</strong> ${safeUseCase}</li>
      <li><strong>Source:</strong> ${safeSource}</li>
    </ul>
    ${safeNotes ? `<div style="background:#FBF1E7;border-left:3px solid #FA6F61;padding:10px 14px;border-radius:6px;margin-bottom:16px;font-size:13.5px;color:#231C18;">${safeNotes}</div>` : ''}
    <p style="margin:12px 0 0;font-size:13px;color:#5B504A;">
      Review and send an invite from <a href="${config.appUrl}" style="color:#1F6B5C;">UNO Data Super Admin</a>.
    </p>
  </div>
</body>
</html>`;

  return sendResendEmail(config, {
    to: params.to,
    subject: `UNO Data waitlist request: ${params.applicantEmail}`,
    html,
    text: `New waitlist request: ${params.applicantEmail}\nName: ${params.name || 'Not provided'}\nCompany: ${params.company || 'Not provided'}\nUse case: ${params.useCase || 'General'}\nSource: ${params.source || 'web'}\n${params.notes ? `Notes: ${params.notes}\n` : ''}\nReview in Super Admin at ${config.appUrl}.`,
    replyTo: params.applicantEmail,
  });
}

export async function sendConnectionAlertEmail(
  config: AppConfig,
  params: {
    to: string;
    workspaceName?: string;
    connectionName: string;
    connectorId: string;
    clientName?: string | null;
    alertKind: 'needs_reauth' | 'token_expiring' | 'sync_stale';
    detail: string;
    reconnectUrl: string;
  }
): Promise<SendEmailResult> {
  const safeWs = escapeHtmlText(params.workspaceName?.trim() || 'UNO Data');
  const safeConn = escapeHtmlText(params.connectionName);
  const safeConnector = escapeHtmlText(params.connectorId);
  const safeClient = params.clientName?.trim() ? escapeHtmlText(params.clientName.trim()) : '';
  const safeDetail = escapeHtmlText(params.detail);
  const badgeLabel =
    params.alertKind === 'needs_reauth'
      ? 'Reconnect Required'
      : params.alertKind === 'token_expiring'
      ? 'OAuth Token Expiring'
      : 'Stale Sync Warning';
  const accent = params.alertKind === 'needs_reauth' ? '#C0392B' : '#D97706';
  const subjectPrefix =
    params.alertKind === 'needs_reauth'
      ? 'Action needed — reconnect'
      : params.alertKind === 'token_expiring'
      ? 'Expiring OAuth token:'
      : 'Stale data sync warning:';
  const ctaLabel =
    params.alertKind === 'sync_stale' ? 'Review Connection & Sync →' : '1-Click Reconnect →';

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:32px 16px;background:#FBF1E7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#231C18;">
  <div style="max-width:560px;margin:0 auto;background:#FFFCF8;border:1px solid #E7DACB;border-radius:14px;padding:32px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${accent};margin-bottom:8px;">
      ${safeWs} &middot; ${badgeLabel}
    </div>
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#1C1613;">
      ${safeConn}${safeClient ? ` (${safeClient})` : ''}
    </h1>
    <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#5B504A;">
      Connector: <strong>${safeConnector}</strong><br/>
      ${safeDetail}
    </p>
    <div style="margin:22px 0;">
      <a href="${params.reconnectUrl}" style="display:inline-block;background:${accent};color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:9px;">
        ${ctaLabel}
      </a>
    </div>
    <p style="margin:16px 0 0;font-size:12px;color:#8A7D75;line-height:1.5;">
      Reconnecting updates credentials in place and preserves all historical data, client tags, and dashboards.<br/>
      Direct link: <a href="${params.reconnectUrl}" style="color:#1F6B5C;">${params.reconnectUrl}</a>
    </p>
  </div>
</body>
</html>`;

  return sendResendEmail(config, {
    to: params.to,
    subject: `[${params.workspaceName || 'UNO Data'}] ${subjectPrefix} ${params.connectionName}`,
    html,
    text: `${badgeLabel}: ${params.connectionName} [${params.connectorId}]${params.clientName ? ` (${params.clientName})` : ''}\n\n${params.detail}\n\nFix here: ${params.reconnectUrl}`,
  });
}



