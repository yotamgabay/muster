/**
 * What a brain note may never hold: pay, sick days, leave, performance, dismissal, keys and passwords.
 * Pure: the proposer, the editor and the tests share it. Matching is whole-word, like knowledge/match.ts.
 */

import { whole } from "../knowledge/match";

const WORDS = [
  // Pay, bonuses and payslips.
  "salary",
  "salaries",
  "salaried",
  "compensation",
  "bonus",
  "bonuses",
  "payslip",
  "payslips",
  "pay rise",
  "pay raise",
  // Sick days and leave.
  "sick",
  "sickness",
  "sicknesses",
  "sickday",
  "sickdays",
  "sick day",
  "sick days",
  "sick leave",
  "sickleave",
  "parental leave",
  "vacation",
  "vacations",
  "vacationed",
  "vacationing",
  // Dismissal.
  "fired",
  "firing",
  "firings",
  "dismiss",
  "dismisses",
  "dismissed",
  "dismissing",
  "dismissal",
  "dismissals",
  // Opinions about performance.
  "performance review",
  "performance reviews",
  "underperform",
  "underperforms",
  "underperforming",
  "underperformed",
  "poor performer",
  // Passwords.
  "password",
  "passwords",
  "passphrase",
  "passphrases",
  // Hebrew: pay.
  "משכורת",
  "משכורות",
  "משכורתו",
  "משכורתה",
  "משכורתם",
  "משכורתי",
  "שכר",
  "שכרו",
  "שכרה",
  "שכרם",
  "שכרי",
  "בונוס",
  "בונוסים",
  // Hebrew: sick days.
  "מחלה",
  "מחלות",
  "מחלת",
  "מחלתו",
  "מחלתה",
  "מחלתם",
  // Hebrew: leave.
  "חופשה",
  "חופשות",
  "חופשת",
  "חופשתי",
  "חופשתו",
  "חופשתה",
  "חופשתם",
  // Hebrew: dismissal.
  "פיטור",
  "פיטורים",
  "פיטורין",
  "פיטורי",
  "פיטוריו",
  "פיטוריה",
  "פיטורו",
  "פיטורה",
  "פיטוריהם",
  "פיטר",
  "פיטרה",
  "פיטרו",
  "פיטרנו",
  "פיטרתי",
  "לפטר",
  "מפטר",
  "מפטרת",
  "מפטרים",
  "יפטר",
  "יפטרו",
  "תפטר",
  "פוטר",
  "פוטרה",
  "פוטרו",
  "פוטרנו",
  "פוטרתי",
  "מפוטר",
  "מפוטרת",
  "מפוטרים",
  "מפוטרות",
  "יפוטר",
  "יפוטרו",
  "תפוטר",
  // Hebrew: passwords.
  "סיסמה",
  "סיסמאות",
  "סיסמת",
];

const WORD_RES = WORDS.map(whole);

/** Values that look like keys or tokens. */
const SECRET_RES = [
  /\bsk-[A-Za-z0-9_-]{10,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN /,
  /\bBearer\s+\S+/i,
  // Also inside api_key, access_token and apiKey, where \b finds no word start.
  /(?:key|token|secret)["']?\s*[:=]\s*\S+/i,
  /(?<![A-Za-z0-9])(?=[A-Za-z0-9]*[A-Za-z])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{32,}(?![A-Za-z0-9])/,
];

/** True when any of the texts holds something a brain note must never hold. */
export function forbidden(...texts: string[]): boolean {
  return texts.some((t) => WORD_RES.some((re) => re.test(t)) || SECRET_RES.some((re) => re.test(t)));
}
