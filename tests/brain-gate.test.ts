import { describe, expect, it } from "vitest";
import { forbidden } from "@/lib/brain/gate";

describe("forbidden", () => {
  it("blocks pay, sick days, leave, performance and dismissal", () => {
    const texts = [
      "Salary review moves to Q2",
      "The bonus is paid in March",
      "Pay rise for the platform team",
      "She took a sick day",
      "Parental leave starts Monday",
      "Vacation is booked for July",
      "He was fired last week",
      "A performance review is due",
      "Dev underperforms on tests",
      "Poor performer on the team",
    ];
    for (const t of texts) expect(forbidden(t), t).toBe(true);
  });

  it("blocks Hebrew pay, sick and dismissal words", () => {
    expect(forbidden("המשכורת של הצוות תעלה")).toBe(true);
    expect(forbidden("בונוס לסוף השנה")).toBe(true);
    expect(forbidden("הוא בחופשה")).toBe(true);
    expect(forbidden("פוטר מהחברה")).toBe(true);
    expect(forbidden("הסיסמה של הבקשה")).toBe(true);
  });

  it("blocks passwords and secret-looking values", () => {
    expect(forbidden("the password is in the vault")).toBe(true);
    expect(forbidden("passphrase for the backup")).toBe(true);
    expect(forbidden("use sk-abcdefghijklmnop")).toBe(true);
    expect(forbidden("token ghp_abcdefghijklmnopqrstuvwx")).toBe(true);
    expect(forbidden("github_pat_11ABCDEFGHIJKLMNOPQRS")).toBe(true);
    // Split so that this file holds no literal key; the joined text is still the shape the gate must refuse.
    expect(forbidden("AKIA" + "ABCDEFGHIJKLMNOP")).toBe(true);
    expect(forbidden("-----BEGIN " + "RSA PRIVATE KEY-----")).toBe(true);
    expect(forbidden("Authorization: Bearer abc.def")).toBe(true);
    expect(forbidden("api key = hunter2")).toBe(true);
    expect(forbidden("value 4f9c2a7b8d1e6f0a3b5c7d9e2f4a6b8c")).toBe(true);
  });

  it("blocks keys and tokens written as identifiers", () => {
    for (const t of ["api_key=abc", "access_token: abc", "client_secret=abc", "apiKey=abc"])
      expect(forbidden(t), t).toBe(true);
  });

  it("blocks every GitHub token kind", () => {
    for (const p of ["gho_", "ghs_", "ghu_", "ghr_", "ghp_"])
      expect(forbidden(`${p}abcdefghijklmnopqrstuvwx`), p).toBe(true);
  });

  it("blocks the plural and inflected forms of the forbidden words", () => {
    const texts = [
      "The passwords are in the vault",
      "Two bonuses were paid",
      "Vacations start in July",
      "The payslips are late",
      "Two performance reviews are due",
      "פיטורים בצוות",
      "הוא מפוטר",
      "המשכורות עולות",
      "היא בחופשת לידה",
      "מחלת הילד",
      "הסיסמאות בקובץ",
      "הסיסמת הגישה",
      "בונוסים לסוף השנה",
    ];
    for (const t of texts) expect(forbidden(t), t).toBe(true);
  });

  it("does not block ordinary words the team uses", () => {
    expect(forbidden("Performance of the search index improved")).toBe(false);
    expect(forbidden("Health checks run every minute")).toBe(false);
    expect(forbidden("We fire the deploy job on merge")).toBe(false);
    expect(forbidden("Rotate the API token every quarter")).toBe(false);
    expect(forbidden("Release 2.4 ships on Thursday")).toBe(false);
  });

  it("checks every text passed in", () => {
    expect(forbidden("Ship the build", "quote about a bonus", "title")).toBe(true);
    expect(forbidden("Ship the build", "quote", "Sprint review")).toBe(false);
  });
});
