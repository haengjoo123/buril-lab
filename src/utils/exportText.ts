/** Cell text that a spreadsheet program will not run as a formula. */
export function safeSpreadsheetText(value: unknown): string {
    const text = String(value ?? '');
    return /^[=+\-@]/.test(text.trimStart()) ? `'${text}` : text;
}
