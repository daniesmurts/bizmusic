/**
 * Shared look for every email Бизмюзик sends.
 *
 * An email is described as blocks (paragraphs, buttons, fact tables…) and
 * rendered twice: email-safe HTML (tables + inline styles, no external fonts
 * or images) and a plain-text version. Values from users (names, companies)
 * are plain strings inside the blocks and are always escaped, so they can
 * never add markup or links.
 *
 * No "server-only": the CRM lead sheet previews templates in the browser.
 */

export const BRAND_NAME = "Бизмюзик";
export const SUPPORT_EMAIL = "support@bizmuzik.ru";

const SITE_HOST = "bizmuzik.ru";

const COLORS = {
  page: "#f2f3f5",
  card: "#ffffff",
  header: "#0f1117",
  neon: "#5cf387",
  heading: "#0f1117",
  text: "#374151",
  muted: "#6b7280",
  faint: "#9ca3af",
  panel: "#f6f7f9",
  border: "#e5e7eb",
  warning: "#d97706",
  warningBg: "#fffbeb",
  danger: "#dc2626",
  dangerBg: "#fef2f2",
  infoBg: "#f0fdf4",
} as const;

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

// ─── Content model ───────────────────────────────────────────────────────────

/** A run of text inside a paragraph. Strings are shown as-is (escaped). */
export type Inline = string | { bold: string } | { href: string; label: string };

export type Block =
  | { type: "p"; parts: Inline[]; muted?: boolean; italic?: boolean }
  | { type: "list"; items: Inline[][] }
  | { type: "button"; href: string; label: string; showLink?: boolean }
  | { type: "code"; value: string }
  | { type: "facts"; rows: [label: string, value: string][] }
  | { type: "note"; tone: "info" | "warning" | "danger"; parts: Inline[] }
  | { type: "signature"; lines: string[] };

export interface EmailSpec {
  subject: string;
  /** Short line mail apps show next to the subject in the inbox. */
  preheader: string;
  /** Large title at the top of the card. Personal CRM emails leave it out. */
  heading?: string;
  blocks: Block[];
  /** Small print under the card, e.g. why the reader got this email. */
  footerNote?: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

// Block builders, so templates read like the email they produce.
export const bold = (value: string): Inline => ({ bold: value });
export const link = (href: string, label: string): Inline => ({ href, label });
export const p = (...parts: Inline[]): Block => ({ type: "p", parts });
export const muted = (...parts: Inline[]): Block => ({ type: "p", parts, muted: true });
export const italic = (...parts: Inline[]): Block => ({ type: "p", parts, italic: true });
export const list = (...items: (Inline | Inline[])[]): Block => ({
  type: "list",
  items: items.map((item) => (Array.isArray(item) ? item : [item])),
});
export const button = (href: string, label: string, showLink = true): Block => ({ type: "button", href, label, showLink });
export const code = (value: string): Block => ({ type: "code", value });
export const facts = (...rows: [string, string][]): Block => ({ type: "facts", rows });
export const note = (tone: "info" | "warning" | "danger", ...parts: Inline[]): Block => ({ type: "note", tone, parts });
export const signature = (...lines: (string | null | undefined | false)[]): Block => ({
  type: "signature",
  lines: lines.filter((line): line is string => Boolean(line)),
});

// ─── HTML ────────────────────────────────────────────────────────────────────

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Only web and mail links; anything else (javascript:, data:) is dropped. */
function safeHref(href: string): string | null {
  return /^(https?:\/\/|mailto:)/i.test(href.trim()) ? escapeHtml(href.trim()) : null;
}

function inlineHtml(parts: Inline[]): string {
  return parts
    .map((part) => {
      if (typeof part === "string") return escapeHtml(part);
      if ("bold" in part) return `<strong style="color:${COLORS.heading};font-weight:700">${escapeHtml(part.bold)}</strong>`;
      const href = safeHref(part.href);
      const label = escapeHtml(part.label);
      return href
        ? `<a href="${href}" style="color:${COLORS.heading};font-weight:600;text-decoration:underline">${label}</a>`
        : label;
    })
    .join("");
}

function buttonHtml(block: Extract<Block, { type: "button" }>): string {
  const href = safeHref(block.href);
  if (!href) return "";
  const fallback = block.showLink
    ? `<p style="margin:12px 0 0;font-size:12px;line-height:1.5;color:${COLORS.faint}">Если кнопка не открывается, скопируйте ссылку в браузер:<br><a href="${href}" style="color:${COLORS.muted};text-decoration:underline;word-break:break-all">${href}</a></p>`
    : "";
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 24px"><tr><td>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td bgcolor="${COLORS.neon}" style="border-radius:10px;background:${COLORS.neon}">
<a href="${href}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:15px;font-weight:700;line-height:1;color:${COLORS.header};text-decoration:none;border-radius:10px">${escapeHtml(block.label)}</a>
</td></tr></table>${fallback}</td></tr></table>`;
}

function blockHtml(block: Block): string {
  switch (block.type) {
    case "p": {
      const color = block.muted ? COLORS.muted : COLORS.text;
      const size = block.muted ? "14px" : "16px";
      const style = block.italic ? "font-style:italic;" : "";
      return `<p style="margin:0 0 16px;font-size:${size};line-height:1.6;color:${color};${style}">${inlineHtml(block.parts)}</p>`;
    }
    case "list":
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">${block.items
        .map(
          (item) =>
            `<tr><td valign="top" style="padding:0 10px 8px 0;font-size:16px;line-height:1.6;color:${COLORS.neon};font-weight:700">—</td><td style="padding:0 0 8px;font-size:16px;line-height:1.6;color:${COLORS.text}">${inlineHtml(item)}</td></tr>`,
        )
        .join("")}</table>`;
    case "button":
      return buttonHtml(block);
    case "code":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td align="center" style="background:${COLORS.panel};border:1px solid ${COLORS.border};border-radius:12px;padding:20px 12px;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:34px;font-weight:700;letter-spacing:10px;color:${COLORS.heading}">${escapeHtml(block.value)}</td></tr></table>`;
    case "facts":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;background:${COLORS.panel};border-radius:12px"><tr><td style="padding:8px 20px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${block.rows
        .map(
          ([label, value], i) =>
            `<tr><td style="padding:10px 0;font-size:14px;color:${COLORS.muted};${i ? `border-top:1px solid ${COLORS.border};` : ""}">${escapeHtml(label)}</td><td align="right" style="padding:10px 0 10px 12px;font-size:14px;font-weight:700;color:${COLORS.heading};${i ? `border-top:1px solid ${COLORS.border};` : ""}">${escapeHtml(value)}</td></tr>`,
        )
        .join("")}</table></td></tr></table>`;
    case "note": {
      const [border, bg] =
        block.tone === "danger"
          ? [COLORS.danger, COLORS.dangerBg]
          : block.tone === "warning"
            ? [COLORS.warning, COLORS.warningBg]
            : [COLORS.neon, COLORS.infoBg];
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px"><tr><td style="background:${bg};border-left:4px solid ${border};border-radius:8px;padding:14px 16px;font-size:15px;line-height:1.55;color:${COLORS.text}">${inlineHtml(block.parts)}</td></tr></table>`;
    }
    case "signature":
      return `<p style="margin:28px 0 0;padding-top:20px;border-top:1px solid ${COLORS.border};font-size:15px;line-height:1.6;color:${COLORS.text}">${block.lines
        .map((line, i) => (i === 1 ? `<strong style="color:${COLORS.heading}">${escapeHtml(line)}</strong>` : escapeHtml(line)))
        .join("<br>")}</p>`;
  }
}

function renderHtml(spec: EmailSpec): string {
  const heading = spec.heading
    ? `<h1 style="margin:0 0 20px;font-family:${FONT};font-size:24px;line-height:1.25;font-weight:800;letter-spacing:-0.3px;color:${COLORS.heading}">${escapeHtml(spec.heading)}</h1>`
    : "";
  const footerNote = spec.footerNote
    ? `<p style="margin:0 0 10px;font-size:12px;line-height:1.5;color:${COLORS.faint}">${escapeHtml(spec.footerNote)}</p>`
    : "";
  // Invisible filler after the preheader stops mail apps from pulling body text into the preview.
  const previewFiller = "&#8199;&#65279;&#847; ".repeat(40);

  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(spec.subject)}</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.page};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(spec.preheader)}${previewFiller}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.page}">
<tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;font-family:${FONT}">
<tr><td style="background:${COLORS.header};border-radius:16px 16px 0 0;padding:22px 32px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="32" height="32" align="center" valign="middle" style="width:32px;height:32px;background:${COLORS.neon};border-radius:16px;font-size:17px;line-height:32px;font-weight:700;color:${COLORS.header}">&#9834;</td>
<td style="padding-left:10px;font-size:19px;font-weight:900;letter-spacing:0.5px;text-transform:uppercase;color:#ffffff"><a href="https://${SITE_HOST}" style="color:#ffffff;text-decoration:none">Биз<span style="color:${COLORS.neon}">мюзик</span></a></td>
</tr></table>
</td></tr>
<tr><td style="background:${COLORS.card};border-radius:0 0 16px 16px;padding:36px 32px 28px">
${heading}${spec.blocks.map(blockHtml).join("\n")}
</td></tr>
<tr><td align="center" style="padding:24px 16px 0;font-family:${FONT}">
${footerNote}<p style="margin:0;font-size:12px;line-height:1.6;color:${COLORS.faint}">${BRAND_NAME} — легальная музыка для бизнеса<br><a href="https://${SITE_HOST}" style="color:${COLORS.muted};text-decoration:none">${SITE_HOST}</a> · <a href="mailto:${SUPPORT_EMAIL}" style="color:${COLORS.muted};text-decoration:none">${SUPPORT_EMAIL}</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

// ─── Plain text ──────────────────────────────────────────────────────────────

function inlineText(parts: Inline[]): string {
  return parts
    .map((part) => {
      if (typeof part === "string") return part;
      if ("bold" in part) return part.bold;
      return part.href.startsWith("mailto:") ? part.label : `${part.label} (${part.href})`;
    })
    .join("");
}

function blockText(block: Block): string {
  switch (block.type) {
    case "p":
      return inlineText(block.parts);
    case "list":
      return block.items.map((item) => `— ${inlineText(item)}`).join("\n");
    case "button":
      return `${block.label}: ${block.href}`;
    case "code":
      return block.value;
    case "facts":
      return block.rows.map(([label, value]) => `${label}: ${value}`).join("\n");
    case "note":
      return inlineText(block.parts);
    case "signature":
      return block.lines.join("\n");
  }
}

function renderText(spec: EmailSpec): string {
  const sections = [spec.heading, ...spec.blocks.map(blockText), "—", `${BRAND_NAME} · ${SITE_HOST} · ${SUPPORT_EMAIL}`, spec.footerNote];
  return sections.filter((s): s is string => Boolean(s && s.trim())).join("\n\n");
}

export function renderEmail(spec: EmailSpec): RenderedEmail {
  return { subject: spec.subject, html: renderHtml(spec), text: renderText(spec) };
}
