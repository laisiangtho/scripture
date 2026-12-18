/** A failure the account page explains; `code` goes into the address (routes/auth.js). */
export class SignInError extends Error {
  /**
   * @param {string} code
   * @param {string} detail  For the log only.
   * @param {string} [missing]  The setting's name (never its value), shown on the page.
   */
  constructor(code, detail, missing) {
    super(detail);
    this.code = code;
    this.missing = missing;
  }
}
