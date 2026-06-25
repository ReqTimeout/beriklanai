const nodemailer = require('nodemailer');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env'), quiet: true });
dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env.smtp'), quiet: true });
dotenv.config({ path: '/root/.env', quiet: true });

function getSmtpConfig() {
    const host = process.env.SMTP_HOST || 'smtp.hostinger.com';
    const port = Number(process.env.SMTP_PORT || 465);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    return { host, port, user, pass };
}

function isSmtpReady() {
    const cfg = getSmtpConfig();
    return Boolean(cfg.user && cfg.pass && cfg.host && cfg.port);
}

async function sendEmail(to, subject, content, options = {}) {
    const { attachmentPath = null, isHtml = false } = options || {};
    const { host, port, user, pass } = getSmtpConfig();

    if (process.env.OPENCLAW_SAFE_TEST === '1') {
        return {
            accepted: [to],
            rejected: [],
            response: 'SAFE_TEST_SKIP_SEND',
            envelope: { from: process.env.SMTP_FROM || user || 'safe@test.local', to: [to] },
            messageId: `safe-${Date.now()}`,
            preview: String(content || '').slice(0, 200),
        };
    }

    if (!user || !pass) {
        throw new Error('SMTP_USER/SMTP_PASS belum diset di environment');
    }

    const transporter = nodemailer.createTransport({
        host,
        port,
        secure: true,
        auth: {
            user,
            pass
        }
    });

    const mailOptions = {
        from: process.env.SMTP_FROM || user,
        to: to,
        subject: subject,
        ...(isHtml ? { html: content } : { text: content }),
        ...(attachmentPath ? { attachments: [{ path: attachmentPath }] } : {})
    };

    return transporter.sendMail(mailOptions);
}

module.exports = { sendEmail, isSmtpReady, getSmtpConfig };
